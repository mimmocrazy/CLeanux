import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, expect, it, vi } from 'vitest';
import { portsScan, resetScanStores } from '../../src/lib/stores/scans.svelte';
import PortsView from '../../src/lib/PortsView.svelte';
import type { SocketScan } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const listing: SocketScan = {
	sockets: [{
		protocol: 'tcp', local: '127.0.0.1:631', remote: null, state: 'listen', uid: 0, user: 'root',
		inode: 10, holders: [], registered_service: null, dev_service: null
	}],
	summary: { total: 1, listening: 1, unattributed: 1, unattributed_other_user: 1 },
	current_uid: 1000,
	unattributed_inodes: [10],
	tables_unavailable: []
};

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
});

it('keeps the original socket scan when the user leaves and reopens Ports', async () => {
	let finish!: (value: SocketScan) => void;
	const pending = new Promise<SocketScan>((resolve) => { finish = resolve; });
	invoke.mockReturnValue(pending);
	const first = render(PortsView);
	first.unmount();
	render(PortsView);
	expect(invoke).toHaveBeenCalledTimes(1);
	finish(listing);
	expect(await screen.findByText('631')).toBeInTheDocument();
	expect(portsScan.pending).toBe(false);
});

it('discards an old Identify response after a new scan even if a socket inode is reused', async () => {
	portsScan.set(listing);
	let finish!: (result: unknown) => void;
	const pending = new Promise((resolve) => { finish = resolve; });
	invoke.mockReturnValueOnce(pending);
	render(PortsView);
	await fireEvent.click(screen.getByRole('button', { name: 'Identify' }));
	expect(invoke).toHaveBeenCalledWith('identify_sockets', { inodes: [10] });
	portsScan.set({ ...listing, sockets: [{ ...listing.sockets[0], local: '127.0.0.1:9100' }] });
	await screen.findByText('9100');
	finish({ requested: 1, truncated: false, holders: [{ inode: 10, pid: 24, comm: 'cupsd', start_time: 12 }] });
	expect(await screen.findByRole('button', { name: 'Identify' })).toBeEnabled();
	expect(portsScan.result?.sockets[0].holders).toEqual([]);
});
