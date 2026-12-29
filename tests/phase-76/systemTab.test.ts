/**
 * Phase 76 — the System tab of Updates, on a machine whose system is one image.
 *
 * What it must never do: say "up to date" when it could not tell, offer a download that is
 * already there, or start one without asking first.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import UpdatesView from '../../src/lib/UpdatesView.svelte';
import { updatesAskFirst, updatesLineFor } from '../../src/lib/headerFigures';
import { failedUpdateManagers, updatePartsFor } from '../../src/lib/homeMetrics';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { SystemImage, UpdateReport } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		minimize: vi.fn(),
		toggleMaximize: vi.fn(),
		close: vi.fn(),
		isMaximized: vi.fn().mockResolvedValue(false),
		onResized: vi.fn().mockResolvedValue(vi.fn())
	})
}));

const image = (over: Partial<SystemImage> = {}): SystemImage => ({
	name: 'bluefin:stable',
	running: '45.20261214',
	ready: null,
	offered: null,
	busy: false,
	automatic: true,
	...over
});

const report = (system: SystemImage | null, system_error: string | null = null): UpdateReport => ({
	apt: [],
	apt_available: false,
	snaps: [],
	snap_available: false,
	snap_schedule: { timer: null, last: null, next: null },
	flatpaks: [],
	flatpak_available: true,
	system,
	system_available: true,
	system_error,
	context: { index_age_seconds: null, unattended_upgrades: false, reboot_required: false, reboot_required_by: [] }
});

const PREFERENCES = {
	refresh_seconds: 0,
	sort_column: 'memory',
	sort_descending: true,
	show_system: false,
	system_overrides: {},
	onboarding_completed: true,
	ui_scale: 1,
	vitals_poll_ms: 5000,
	big_files_min_size_bytes: 100 * 1024 * 1024
};
const BLUEFIN = { flatpak: true, snap: false, dnf: false, pacman: false, dpkg: false, system_image: true };

function answer(found: UpdateReport) {
	const answers: Record<string, unknown> = {
		load_preferences: PREFERENCES,
		package_managers_available: BLUEFIN,
		updates_available: true,
		scan_updates: found,
		update_system_image: 'The new version is ready. Restart when you like to start using it.'
	};
	invoke.mockImplementation((command: string) => Promise.resolve(answers[command] ?? null));
}
const asked = (command: string) => invoke.mock.calls.filter(([name]) => name === command).length;
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
	invoke.mockReset();
	resetScanStores();
});
afterEach(() => vi.useRealTimers());

async function open(found: UpdateReport) {
	answer(found);
	render(UpdatesView, { activeTab: 'system' });
	await settle();
}

describe('the tab', () => {
	it('comes first on an image-based system, where dnf is not mentioned at all', async () => {
		answer(report(image()));
		render(App);
		await settle();
		const rail = screen.getByRole('navigation', { name: 'Sections' });
		await fireEvent.click(within(rail).getByRole('button', { name: /^Updates/ }));
		await settle();

		expect(screen.getAllByRole('tab').map((tab) => tab.textContent?.trim())).toEqual(['System', 'Flatpak']);
		expect(screen.getByRole('tab', { name: 'System' })).toHaveAttribute('aria-selected', 'true');
		await fireEvent.click(screen.getByRole('button', { name: /4 not on this system/ }));
		expect(screen.queryByRole('button', { name: 'Dnf' })).toBeNull();
	});

	it('shows a downloaded version, the one it replaces, and no way to download it again', async () => {
		await open(report(image({ ready: '45.20261221' })));
		expect(screen.getByText('Already downloaded: it starts the next time you restart.')).toBeInTheDocument();
		expect(document.querySelector('.row .to')).toHaveTextContent('45.20261221');
		expect(document.querySelector('.row .from')).toHaveTextContent('45.20261214');
		expect(screen.queryByRole('button', { name: 'Download…' })).toBeNull();
	});

	it('downloads only after the dialog, which promises no restart', async () => {
		await open(report(image({ offered: '45.20261221' })));
		await fireEvent.click(screen.getByRole('button', { name: 'Download…' }));
		const dialog = screen.getByRole('dialog');
		expect(dialog).toHaveTextContent('nothing will be restarted for you');
		expect(dialog).not.toHaveTextContent('configuration files');
		expect(asked('update_system_image')).toBe(0);

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));
		await settle();
		expect(asked('update_system_image')).toBe(1);
		expect(asked('scan_updates')).toBe(2);
	});

	it('is still working when you leave the tab and come back before the end', async () => {
		answer(report(image({ offered: '45.20261221' })));
		const others = invoke.getMockImplementation()!;
		let finish = (_: string) => {};
		const download = new Promise<string>((resolve) => (finish = resolve));
		invoke.mockImplementation((command: string) => (command === 'update_system_image' ? download : others(command)));

		const first = render(UpdatesView, { activeTab: 'system' });
		await fireEvent.click(await screen.findByRole('button', { name: 'Download…' }));
		await fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Download' }));
		first.unmount();

		render(UpdatesView, { activeTab: 'system' });
		expect(await screen.findByText('Working.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Download…' })).toBeDisabled();

		finish('The new version is ready.');
		await vi.waitFor(() => expect(screen.queryByText('Working.')).toBeNull());
		expect(asked('scan_updates')).toBe(2);
	});

	it('looks for one when none is known, and waits while the system is working', async () => {
		await open(report(image()));
		// Reading what it knows is not looking: a month-old Bluefin said "up to date" here.
		expect(screen.getByText('No new version known')).toBeInTheDocument();
		expect(screen.queryByText('Up to date')).toBeNull();
		expect(screen.getByRole('button', { name: 'Look for an update…' })).toBeEnabled();
	});

	it('is disabled while the system is already updating itself', async () => {
		await open(report(image({ busy: true })));
		expect(screen.getByRole('button', { name: 'Look for an update…' })).toBeDisabled();
	});

	it('does not read a failed check as up to date', async () => {
		await open(report(null, 'could not run rpm-ostree'));
		expect(screen.getByText('The system check failed')).toBeInTheDocument();
		expect(screen.queryByText('Up to date')).toBeNull();
	});
});

describe('the figures elsewhere', () => {
	it('count one update when a version is waiting, and none when nothing is', () => {
		expect(updatePartsFor(report(image({ ready: 'b' })))?.system).toBe(1);
		expect(updatePartsFor(report(image({ offered: 'b' })))?.system).toBe(1);
		expect(updatePartsFor(report(image()))?.system).toBe(0);
	});

	it('name the system when it could not be checked, and leave it out on other machines', () => {
		expect(failedUpdateManagers(report(null, 'no'))).toEqual(['System']);
		expect(updatePartsFor(report(null, 'no'))).not.toHaveProperty('system');
		expect(updatePartsFor({ ...report(null), system_available: false })).not.toHaveProperty('system');
	});

	it('say in the header what is waiting', () => {
		expect(updatesLineFor(report(image({ ready: 'b' })), 'system')).toBe('A new version starts at the next restart.');
		expect(updatesLineFor(report(image({ offered: 'b' })), 'system')).toBe('A new version can be downloaded.');
		expect(updatesLineFor(report(image()), 'system')).toBe('No new version of the system is known.');
		expect(updatesLineFor(report(null, 'no'), 'system')).toBeNull();
	});

	it('promise to ask first only where nothing happens by itself', () => {
		const byHand = image({ automatic: false });
		expect(updatesAskFirst(report(byHand), 'system')).toBe(true);
		expect(updatesAskFirst(report({ ...byHand, offered: 'b' }), 'system')).toBe(true);
		expect(updatesAskFirst(report({ ...byHand, ready: 'b' }), 'system')).toBe(false);
		expect(updatesAskFirst(report(image()), 'system')).toBe(false);
		expect(updatesAskFirst(report(image()), 'flatpak')).toBe(true);

		const snaps = report(null);
		expect(updatesAskFirst(snaps, 'snap')).toBe(true);
		expect(updatesAskFirst({ ...snaps, snap_schedule: { ...snaps.snap_schedule, next: 'today at 18:40' } }, 'snap')).toBe(false);
	});
});
