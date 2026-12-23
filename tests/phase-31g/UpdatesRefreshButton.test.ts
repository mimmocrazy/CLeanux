/**
 * Phase 31G, item 4 — Updates/Apt showed two stacked Refresh buttons: the generic top-level one
 * and `AptUpdatesCard`'s own "Refresh index". They were the same action offered twice, so the
 * generic one was hidden once the apt card was on screen.
 *
 * Phase 61D settles it differently: the plain re-read is the page header's Refresh on every
 * screen (`headerRefresh` in `App.svelte`, calling `UpdatesView.rescan()`), present whenever a
 * package manager exists — so it is also the retry after a failed first scan. The view itself
 * renders no Refresh at all, and the apt card's button says what it does: "Refresh index…".
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
	snaps: [],
	snap_available: true,
	snap_schedule: { timer: '00:00~24:00/4', last: 'today at 09:39', next: 'today at 16:41' },
	flatpaks: [],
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

const APP = readFileSync(resolve(__dirname, '../../src/App.svelte'), 'utf8');

describe('one Refresh for Updates, in the page header', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it.each(['apt', 'snap', 'flatpak'] as const)('renders no Refresh of its own on the %s tab', async (activeTab) => {
		mockBackend();
		render(UpdatesView, { props: { activeTab } });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_updates'));

		expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();
	});

	it('words the apt card\'s index download apart from the header\'s re-read', async () => {
		mockBackend();
		render(UpdatesView, { props: { activeTab: 'apt' } });
		await waitFor(() => expect(screen.getByText('curl')).toBeInTheDocument());

		expect(screen.getByRole('button', { name: 'Refresh index…' })).toBeInTheDocument();
	});

	it('wires the header Refresh to the view whenever a package manager exists', () => {
		expect(APP).toContain("if (tab === 'updates' && updatesAvailability.available) {");
		expect(APP).toContain('run: () => updatesView?.rescan()');
	});

	it('re-scans through rescan() after a failed auto-scan — the retry path', async () => {
		let fail = true;
		invoke.mockImplementation((command: string) => {
			if (command === 'updates_available') return Promise.resolve(true);
			if (command === 'scan_updates') {
				return fail ? Promise.reject(new Error('apt is locked')) : Promise.resolve(REPORT);
			}
			return Promise.resolve('done');
		});

		const { component } = render(UpdatesView, { props: { activeTab: 'apt' } });
		await waitFor(() => expect(screen.getByText('The automatic scan failed')).toBeInTheDocument());

		fail = false;
		await component.rescan();
		await waitFor(() => expect(screen.getByText('curl')).toBeInTheDocument());
	});
});
