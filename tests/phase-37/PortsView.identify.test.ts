/**
 * Phase 37 — inode 0 must never reach a second "Identify" click, and the button must never sit
 * there enabled with nothing it could actually resolve.
 *
 * Two bugs, both from the same root cause: the kernel writes inode 0 into a `/proc/net` row
 * that never had a file-descriptor owner (commonly TIME_WAIT), and no process can ever hold
 * it. `crates/cleanux-net`'s `unattributed_inodes()` now excludes it from what a scan reports
 * as identifiable — these fixtures assume that fixed backend shape — but two frontend spots
 * independently derived the same list and needed the same fix: `PortsView`'s `merge()`, which
 * recomputes `unattributed_inodes` after a round-trip, and `IdentifyBanner`'s decision to show
 * the button at all, which used to key off `unattributed_other_user` alone — a count inode 0
 * does not appear in for reasons that have nothing to do with permission.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args),
}));

const PortsView = (await import('../../src/lib/PortsView.svelte')).default;

/** cups on 631, owned by root and unattributed with a real, nonzero inode. */
const CUPS = {
	protocol: 'tcp',
	local: '127.0.0.1:631',
	remote: null,
	state: 'listen',
	uid: 0,
	inode: 161059,
	holders: [],
};

/** A root-owned TIME_WAIT row: unattributed, another user's, and inode 0 — the case the
 * helper's own "0 is not a socket inode" guard exists for (tests/phase-7/identify_guard.rs). */
const TIME_WAIT = {
	protocol: 'tcp',
	local: '127.0.0.1:9998',
	remote: '93.184.216.34:443',
	state: 'time_wait',
	uid: 0,
	inode: 0,
	holders: [],
};

function respond(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return typeof value === 'function' ? value() : Promise.resolve(value);
		}
		return Promise.reject(new Error(`unexpected command ${command}`));
	});
}

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

describe('PortsView — inode 0 (Phase 37)', () => {
	it('never sends inode 0 to identify_sockets, only what a fixed backend now reports', async () => {
		respond({
			scan_sockets: {
				sockets: [CUPS, TIME_WAIT],
				summary: { total: 2, listening: 1, unattributed: 2, unattributed_other_user: 2 },
				current_uid: 1000,
				// The fixed cleanux-net already excludes inode 0 here — this is the shape the
				// backend now sends, not something PortsView filters on the way in.
				unattributed_inodes: [161059],
				tables_unavailable: [],
			},
			identify_sockets: {
				requested: 1,
				holders: [{ inode: 161059, pid: 1000, comm: 'cupsd', start_time: 900 }],
			},
		});
		render(PortsView);
		await waitFor(() => expect(screen.getByText('631')).toBeTruthy());

		await fireEvent.click(screen.getByRole('button', { name: 'Identify' }));

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('identify_sockets', { inodes: [161059] }),
		);
	});

	it('does not put inode 0 back on the list after a merge', async () => {
		respond({
			scan_sockets: {
				sockets: [CUPS, TIME_WAIT],
				summary: { total: 2, listening: 1, unattributed: 2, unattributed_other_user: 2 },
				current_uid: 1000,
				unattributed_inodes: [161059],
				tables_unavailable: [],
			},
			identify_sockets: {
				requested: 1,
				holders: [{ inode: 161059, pid: 1000, comm: 'cupsd', start_time: 900 }],
			},
		});
		render(PortsView);
		await waitFor(() => expect(screen.getByText('631')).toBeTruthy());

		await fireEvent.click(screen.getByRole('button', { name: 'Identify' }));
		await waitFor(() => expect(screen.getByText('cupsd')).toBeTruthy());

		// cupsd is named now; the TIME_WAIT row's inode is still 0 and still has no holder, so
		// it is still "unattributed" — but the banner must not offer a second round of Identify
		// over an inode that can only ever be refused.
		expect(screen.queryByRole('button', { name: 'Identify' })).toBeNull();
		expect(invoke).not.toHaveBeenCalledWith('identify_sockets', { inodes: [0] });
	});

	it('offers no Identify when the only other-user sockets are all inode 0', async () => {
		// Every unattributed socket belongs to root, so the naive "unattributed_other_user > 0"
		// check alone would show an enabled button that could only ever be refused.
		respond({
			scan_sockets: {
				sockets: [TIME_WAIT],
				summary: { total: 1, listening: 0, unattributed: 1, unattributed_other_user: 1 },
				current_uid: 1000,
				unattributed_inodes: [],
				tables_unavailable: [],
			},
		});
		render(PortsView);

		await waitFor(() => expect(screen.getByText(/could not be attributed/)).toBeTruthy());
		expect(screen.queryByRole('button', { name: 'Identify' })).toBeNull();
		expect(screen.getByText(/does not associate/)).toBeTruthy();
	});
});
