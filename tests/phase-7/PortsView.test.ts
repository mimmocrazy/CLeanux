/**
 * Phase 7 — the Ports tab.
 *
 * The load-bearing behaviours: nothing scans on mount, the count of what could *not* be
 * attributed is on screen whether or not the user acts on it, "Identify" says it only looks,
 * and "Free port" is offered exclusively for sockets the user owns and never fires without
 * the confirmation dialog.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Module-level stores outlive the components that read them, which is the point — and the
// reason a test must start from a known-empty one rather than inheriting the previous test's.
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args),
}));

const PortsView = (await import('../../src/lib/PortsView.svelte')).default;

/** cups on 631, owned by root and unattributed — the case Identify exists for. */
const CUPS = {
	protocol: 'tcp',
	local: '127.0.0.1:631',
	remote: null,
	state: 'listen',
	uid: 0,
	inode: 161059,
	holders: [],
};

/** The user's own dev server, already named by the unprivileged pass. */
const DEV_SERVER = {
	protocol: 'tcp',
	local: '127.0.0.1:8080',
	remote: null,
	state: 'listen',
	uid: 1000,
	inode: 53180,
	holders: [{ pid: 2000, comm: 'python3', start_time: 4500 }],
};

/** An established connection, hidden until the user asks for connections. */
const CONNECTION = {
	protocol: 'tcp',
	local: '192.168.1.101:49586',
	remote: '34.216.184.93:80',
	state: 'established',
	uid: 1000,
	inode: 321378,
	holders: [{ pid: 2000, comm: 'python3', start_time: 4500 }],
};

const SCAN = {
	sockets: [CUPS, DEV_SERVER, CONNECTION],
	summary: {
		total: 3,
		listening: 2,
		unattributed: 1,
		unattributed_other_user: 1,
	},
	current_uid: 1000,
	unattributed_inodes: [161059],
	tables_unavailable: [],
};

function respond(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return typeof value === 'function' ? value() : Promise.resolve(value);
		}
		if (command === 'scan_sockets') return Promise.resolve(SCAN);
		return Promise.reject(new Error(`unexpected command ${command}`));
	});
}

async function scan() {
	await waitFor(() => expect(screen.getByText('631')).toBeTruthy());
}

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
	respond();
});

describe('PortsView', () => {
	it('reads sockets automatically on mount', async () => {
		render(PortsView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_sockets'));
		await waitFor(() => expect(screen.getByText('631')).toBeTruthy());
	});

	it('lists listening sockets and hides connections until they are asked for', async () => {
		// Phase 64: the connections are the list's last group, shut, with their count on it.
		render(PortsView);
		await scan();

		expect(screen.getByText('8080')).toBeTruthy();
		expect(screen.queryByText('34.216.184.93:80')).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Open connections' }));
		await fireEvent.click(screen.getByRole('button', { name: /^Show what python3 is connected to/ }));
		expect(screen.getByText('34.216.184.93:80')).toBeTruthy();
	});

	it('states how many sockets could not be attributed rather than listing only the rest', async () => {
		// The failure this phase exists to prevent: a dashboard showing the rows it could name
		// and saying nothing about the others looks complete and is not.
		render(PortsView);
		await scan();

		expect(
			screen.getByText(/1 of 3 sockets could not be attributed/),
		).toBeTruthy();
		expect(screen.getByText('631')).toBeTruthy();
	});

	it('shows the owner of a socket it could not attribute', async () => {
		render(PortsView);
		await scan();

		// "not identified" alone would be a dead end. The uid column is always readable, so
		// the row can at least say whose it is.
		expect(screen.getByText(/not identified/)).toBeTruthy();
		expect(screen.getByText('root')).toBeTruthy();
	});

	it('says that Identify only looks, before the user presses it', async () => {
		render(PortsView);
		await scan();

		expect(screen.getByText(/only looks/)).toBeTruthy();
		expect(screen.getByText(/changes nothing/)).toBeTruthy();
	});

	it('asks the helper about exactly the inodes the scan reported as missing', async () => {
		render(PortsView);
		await scan();

		respond({
			identify_sockets: {
				requested: 1,
				holders: [{ inode: 161059, pid: 1000, comm: 'cupsd', start_time: 900 }],
				truncated: false,
			},
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Identify' }));

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('identify_sockets', {
				inodes: [161059],
			}),
		);
	});

	it('merges what the helper named into the rows already on screen', async () => {
		render(PortsView);
		await scan();

		respond({
			identify_sockets: {
				requested: 1,
				holders: [{ inode: 161059, pid: 1000, comm: 'cupsd', start_time: 900 }],
				truncated: false,
			},
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Identify' }));

		await waitFor(() => expect(screen.getByText('cupsd')).toBeTruthy());
		// The banner goes away because nothing is unattributed any more, and the rows the
		// unprivileged pass had already named are untouched.
		expect(screen.queryByText(/could not be attributed/)).toBeNull();
		expect(within(screen.getByRole('region', { name: 'Main ports' })).getByText('python3')).toBeTruthy();
	});

	it('reports how many were named when the helper could not name them all', async () => {
		// A socket released between the scan and the check has no holder to find. Rounding
		// that up to "done" would leave a row unexplained.
		render(PortsView);
		await scan();

		respond({ identify_sockets: { requested: 1, holders: [], truncated: false } });
		await fireEvent.click(screen.getByRole('button', { name: 'Identify' }));

		await waitFor(() =>
			expect(screen.getByText(/Nothing new could be named/)).toBeTruthy(),
		);
	});

	it('says the scan hit a safety limit when the helper reports it was truncated', async () => {
		// RESEXHAUST-001: the /proc walk can stop early against a fixed bound. The UI must say
		// so rather than presenting a partial holder list as if it were the whole answer.
		render(PortsView);
		await scan();

		respond({
			identify_sockets: {
				requested: 1,
				holders: [{ inode: 161059, pid: 1000, comm: 'cupsd', start_time: 900 }],
				truncated: true,
			},
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Identify' }));

		await waitFor(() =>
			expect(
				screen.getByText(/hit a safety limit partway through/),
			).toBeTruthy(),
		);
	});

	it('shows the helper’s refusal instead of pretending the identify worked', async () => {
		render(PortsView);
		await scan();

		respond({
			identify_sockets: () =>
				Promise.reject('Authentication was cancelled; nothing was identified'),
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Identify' }));

		await waitFor(() =>
			expect(screen.getByRole('alert').textContent).toContain('cancelled'),
		);
	});

	it('offers no Identify when authenticating would not help', async () => {
		// Every unattributed socket belongs to this user, so their holders have simply exited.
		respond({
			scan_sockets: {
				...SCAN,
				sockets: [{ ...DEV_SERVER, holders: [] }],
				summary: {
					total: 1,
					listening: 1,
					unattributed: 1,
					unattributed_other_user: 0,
				},
				unattributed_inodes: [53180],
			},
		});
		render(PortsView);

		await waitFor(() =>
			expect(screen.getByText(/could not be attributed/)).toBeTruthy(),
		);
		expect(screen.queryByRole('button', { name: 'Identify' })).toBeNull();
		expect(screen.getByText(/authenticating would not help/)).toBeTruthy();
	});

	it('never frees a port without the confirmation dialog', async () => {
		render(PortsView);
		await scan();

		await fireEvent.click(
			screen.getByRole('button', { name: 'Free port 127.0.0.1:8080' }),
		);

		expect(screen.getByRole('dialog')).toBeTruthy();
		expect(invoke).not.toHaveBeenCalledWith(
			'terminate_process',
			expect.anything(),
		);
	});

	it('terminates exactly the reviewed process, carrying its start time', async () => {
		render(PortsView);
		await scan();
		await fireEvent.click(
			screen.getByRole('button', { name: 'Free port 127.0.0.1:8080' }),
		);

		respond({ terminate_process: 'Signal sent to process 2000' });
		await fireEvent.click(
			screen.getByRole('button', { name: 'Quit' }),
		);

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('terminate_process', {
				pid: 2000,
				startTime: 4500,
				ownerUid: 1000,
				force: false,
			}),
		);
	});

	it('cancelling the dialog signals nothing', async () => {
		render(PortsView);
		await scan();
		await fireEvent.click(
			screen.getByRole('button', { name: 'Free port 127.0.0.1:8080' }),
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(screen.queryByRole('dialog')).toBeNull();
		expect(invoke).not.toHaveBeenCalledWith(
			'terminate_process',
			expect.anything(),
		);
	});

	it('says which tables could not be read instead of silently listing fewer sockets', async () => {
		// A machine without IPv6 has no /proc/net/tcp6, and a shorter list with no explanation
		// is indistinguishable from a machine with nothing listening on it.
		respond({
			scan_sockets: { ...SCAN, tables_unavailable: ['/proc/net/tcp6'] },
		});
		render(PortsView);

		await waitFor(() =>
			expect(
				screen.getByText(/\/proc\/net\/tcp6 could not be read/),
			).toBeTruthy(),
		);
	});

	it(
		'a manual Refresh started before a terminate does not clobber the terminate’s own re-scan ' +
			'when the manual call resolves later (Phase 54)',
		async () => {
			// The bug this guards: `rescan()` had no staleness check, so a Refresh clicked while
			// `confirmFree()`'s own post-terminate re-scan is also in flight could resolve after
			// it and silently put the just-freed port back on screen.
			const { component } = render(PortsView);
			await scan();

			let scanCalls = 0;
			let resolveStale!: (value: typeof SCAN) => void;
			let resolveFresh!: (value: typeof SCAN) => void;
			const stale = new Promise<typeof SCAN>((res) => {
				resolveStale = res;
			});
			const fresh = new Promise<typeof SCAN>((res) => {
				resolveFresh = res;
			});
			invoke.mockImplementation((command: string) => {
				if (command === 'scan_sockets') {
					scanCalls += 1;
					return scanCalls === 1 ? stale : fresh;
				}
				if (command === 'terminate_process') {
					return Promise.resolve('Signal sent to process 2000');
				}
				return Promise.reject(new Error(`unexpected command ${command}`));
			});

			// The manual Refresh starts first — this is the slower call that must not win.
			// Phase 61D: Refresh is the page header's button, which calls the view's `rescan()`.
			void component.rescan();

			// While it is still pending, the user kills the dev server's port. `confirmFree`'s own
			// re-scan is the second `scan_sockets` call, started after the manual one.
			await fireEvent.click(
				screen.getByRole('button', { name: 'Free port 127.0.0.1:8080' }),
			);
			await fireEvent.click(
				screen.getByRole('button', { name: 'Quit' }),
			);

			// The fresher call (started second) resolves first, showing the port is gone.
			const freshResult = {
				...SCAN,
				sockets: [CUPS, CONNECTION],
				summary: { ...SCAN.summary, total: 2 },
			};
			resolveFresh(freshResult);
			await waitFor(() =>
				expect(screen.queryByText('8080')).toBeNull(),
			);

			// The stale manual Refresh (started first) resolves last, with the full list — it
			// must not silently restore the port that was just handled.
			resolveStale(SCAN);
			await waitFor(() =>
				expect(screen.queryByText('8080')).toBeNull(),
			);
		},
	);
});
