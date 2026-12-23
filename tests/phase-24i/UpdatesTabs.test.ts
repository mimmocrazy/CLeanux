/**
 * Phase 24I, items 6 & 7 — Updates gets the same pill-tab pattern Cleaner already has, and the
 * unattended-upgrades context block moves below whichever card is active.
 *
 * `UpdatesView.svelte` still fetches one combined report for all three package managers — only
 * `activeTab` (owned by `App.svelte`, mirroring `applicationsTab`/`cleanerTab`) changes which
 * card renders. This pins both halves: exactly one card in the DOM at a time, switching the
 * prop swaps it, and the context block always lands after the card region in DOM order,
 * regardless of which pill is active.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const UpdatesView = (await import('../../src/lib/UpdatesView.svelte')).default;

const REPORT = {
	apt: [
		{
			name: 'curl',
			architecture: 'amd64',
			from_version: '8.5.0-1',
			to_version: '8.5.0-2',
			origin: 'resolute-security',
			security: true,
			status: 'ready'
		}
	],
	apt_available: true,
	snaps: [
		{
			name: 'firefox',
			version: '153.0-1',
			revision: '8664',
			size: '270MB',
			publisher: 'mozilla**',
			notes: '-'
		}
	],
	snap_available: true,
	snap_schedule: { timer: '00:00~24:00/4', last: 'today at 09:39', next: 'today at 16:41' },
	flatpaks: [
		{
			reference: 'com.obsproject.Studio',
			version: '32.3.0',
			branch: 'stable',
			installation: 'user'
		}
	],
	flatpak_available: true,
	context: {
		index_age_seconds: 7200,
		unattended_upgrades: true,
		reboot_required: false,
		reboot_required_by: []
	}
};

function mockBackend() {
	invoke.mockImplementation((command: string) => {
		if (command === 'updates_available') return Promise.resolve(true);
		if (command === 'scan_updates') return Promise.resolve(REPORT);
		return Promise.resolve('done');
	});
}

describe('UpdatesView — activeTab picks exactly one card', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it('defaults to apt, showing only the apt card', async () => {
		mockBackend();
		render(UpdatesView);
		await waitFor(() => expect(screen.getByText('curl')).toBeInTheDocument());

		expect(screen.queryByText('firefox')).not.toBeInTheDocument();
		expect(screen.queryByText('com.obsproject.Studio')).not.toBeInTheDocument();
	});

	it('shows only the snap card when activeTab is snap', async () => {
		mockBackend();
		render(UpdatesView, { props: { activeTab: 'snap' } });
		await waitFor(() => expect(screen.getByText('firefox')).toBeInTheDocument());

		expect(screen.queryByText('curl')).not.toBeInTheDocument();
		expect(screen.queryByText('com.obsproject.Studio')).not.toBeInTheDocument();
	});

	it('shows only the flatpak card when activeTab is flatpak', async () => {
		mockBackend();
		render(UpdatesView, { props: { activeTab: 'flatpak' } });
		await waitFor(() => expect(screen.getByText('com.obsproject.Studio')).toBeInTheDocument());

		expect(screen.queryByText('curl')).not.toBeInTheDocument();
		expect(screen.queryByText('firefox')).not.toBeInTheDocument();
	});

	it('swaps which card renders when activeTab changes, without a fresh scan', async () => {
		mockBackend();
		const { rerender } = render(UpdatesView, { props: { activeTab: 'apt' } });
		await waitFor(() => expect(screen.getByText('curl')).toBeInTheDocument());

		await rerender({ activeTab: 'snap' });
		await waitFor(() => expect(screen.getByText('firefox')).toBeInTheDocument());
		expect(screen.queryByText('curl')).not.toBeInTheDocument();

		expect(invoke.mock.calls.filter(([command]) => command === 'scan_updates')).toHaveLength(1);
	});

	it('renders the unattended-upgrades context block after the card, on the apt tab', async () => {
		mockBackend();
		const { container } = render(UpdatesView, { props: { activeTab: 'apt' } });
		await waitFor(() => expect(screen.getByText('curl')).toBeInTheDocument());

		const updates = container.querySelector('.updates');
		expect(updates).not.toBeNull();
		const children = Array.from(updates!.children);
		const contextIndex = children.findIndex((el) => el.classList.contains('facts'));
		const cardIndex = children.findIndex(
			(el) => el.textContent?.includes('curl') && !el.classList.contains('facts')
		);
		expect(contextIndex).toBeGreaterThan(-1);
		expect(cardIndex).toBeGreaterThan(-1);
		expect(contextIndex).toBeGreaterThan(cardIndex);

		// The Phase 64 follow-up shows a package manager only its own facts: apt's index and its
		// automatic updates say nothing about snaps, which carry their own schedule.
		expect(screen.getByText(/what this machine already does on its own/i)).toBeInTheDocument();
	});
});
