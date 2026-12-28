/**
 * Phase 61B — the shell's new read in `App.svelte`.
 *
 * The Updates tabs fold the package managers this machine does not have under "not on this
 * system", from the same `package_managers_available` probe Cleaner already makes. Until the
 * probe answers — or if it fails — every tab stays in the row: "could not tell" must never
 * read as "not installed".
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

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

function preferences() {
	return {
		refresh_seconds: 0,
		sort_column: 'memory',
		sort_descending: true,
		show_system: false,
		system_overrides: {},
		onboarding_completed: true,
		ui_scale: 1.0,
		vitals_poll_ms: 5000,
		big_files_min_size_bytes: 100 * 1024 * 1024
	};
}

const UBUNTU = { flatpak: true, snap: true, dnf: false, pacman: false, dpkg: true };

async function settle() {
	await vi.advanceTimersByTimeAsync(0);
}

function answer(overrides: Record<string, () => Promise<unknown>>) {
	invoke.mockImplementation((command: string) => {
		if (command === 'load_preferences') return Promise.resolve(preferences());
		if (command in overrides) return overrides[command]();
		return Promise.resolve(null);
	});
}

async function openUpdates() {
	const rail = screen.getByRole('navigation', { name: 'Sections' });
	await fireEvent.click(within(rail).getByRole('button', { name: 'Updates' }));
	await settle();
}

function tabNames(): string[] {
	return screen.getAllByRole('tab').map((tab) => tab.textContent?.trim() ?? '');
}

beforeEach(() => {
	vi.useFakeTimers();
	resetScanStores();
	invoke.mockReset();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('the Updates tabs follow the package managers present', () => {
	it('shows only the managers this machine has, and folds the rest', async () => {
		answer({ package_managers_available: () => Promise.resolve(UBUNTU) });
		render(App);
		await settle();
		await openUpdates();

		expect(tabNames()).toEqual(['Apt', 'Snap', 'Flatpak']);
		expect(screen.getByRole('button', { name: /3 not on this system/ })).toBeInTheDocument();
	});

	it('keeps every tab when the probe fails — unknown is not absent', async () => {
		answer({ package_managers_available: () => Promise.reject(new Error('probe failed')) });
		render(App);
		await settle();
		await openUpdates();

		expect(tabNames()).toEqual(['Apt', 'Dnf', 'Pacman', 'Snap', 'Flatpak', 'Homebrew']);
		expect(screen.queryByRole('button', { name: /not on this system/ })).toBeNull();
	});

	it('moves the default off Apt on a machine without it', async () => {
		answer({
			package_managers_available: () =>
				Promise.resolve({ flatpak: true, snap: false, dnf: true, pacman: false, dpkg: false })
		});
		render(App);
		await settle();
		await openUpdates();

		expect(tabNames()).toEqual(['Dnf', 'Flatpak']);
		expect(screen.getByRole('tab', { name: 'Dnf' })).toHaveAttribute('aria-selected', 'true');
	});

	it('still reaches a folded manager, which then joins the row while selected', async () => {
		answer({ package_managers_available: () => Promise.resolve(UBUNTU) });
		render(App);
		await settle();
		await openUpdates();

		await fireEvent.click(screen.getByRole('button', { name: /3 not on this system/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Dnf' }));
		await settle();

		expect(screen.getByRole('tab', { name: 'Dnf' })).toHaveAttribute('aria-selected', 'true');
		expect(screen.getByRole('button', { name: /2 not on this system/ })).toBeInTheDocument();
	});
});

describe('the Applications header says when the list was read', () => {
	it('stamps the time of the last successful reading beside the refresh button', async () => {
		vi.setSystemTime(new Date(2026, 9, 12, 14, 2));
		answer({ list_applications: () => Promise.resolve({ groups: [], system_groups: [] }) });
		const { container } = render(App);
		await settle();
		const rail = screen.getByRole('navigation', { name: 'Sections' });
		await fireEvent.click(within(rail).getByRole('button', { name: 'Applications' }));
		await settle();

		const time = container.querySelector('.updated time');
		expect(time?.textContent).toMatch(/14.02/);
		expect(screen.getByRole('button', { name: 'Refresh Applications' })).toBeInTheDocument();
	});

	it('says the reading in the line under the title, and nothing where nothing has been read', async () => {
		answer({
			list_applications: () => Promise.resolve({ groups: [], has_inexact_memory: false }),
			process_metrics: () => Promise.resolve({ io: {}, fds: {}, has_io_baseline: true, processes_total: 432, processes_measured: 157 })
		});
		const { container } = render(App);
		await settle();
		const rail = screen.getByRole('navigation', { name: 'Sections' });
		await fireEvent.click(within(rail).getByRole('button', { name: 'Applications' }));
		await settle();

		expect(container.querySelector('.page-header .subtitle')).toHaveTextContent('0 apps open, 0 processes in all.');

		// `startup_items` answers null here: no reading, so no sentence borrowed from another tab.
		await fireEvent.click(screen.getByRole('tab', { name: 'Services' }));
		await settle();
		expect(container.querySelector('.page-header .subtitle')?.textContent ?? '').not.toMatch(/\d/);
	});
});
