/**
 * Phase 18C — what survives a tab switch, and what is never started without being asked.
 *
 * `App.svelte` wraps its tab panel in `{#key tab}`, so switching tabs destroys the whole
 * component and switching back builds a new one. Before this phase that meant every scan ran
 * again on every visit: the app re-listed every socket, re-read the systemd inventory and
 * re-queried three package managers to redraw screens it had already drawn.
 *
 * Two claims are pinned here, and they are the same claim from two sides:
 *
 * 1. **A revisit costs nothing.** Each view is mounted, unmounted and mounted again, and the
 *    second mount must issue no IPC for work the first mount already did — while still showing
 *    the result, because a cache nobody can see is not a cache.
 * 2. **Phase 23A decides who waits to be asked, and who does not.** Disk keeps its empty state
 *    and its Refresh button — it is still the most expensive thing the app does. Ports, Startup,
 *    Updates and Apps & runtimes all scan on mount now: reading `/proc/net`, enumerating systemd
 *    units, and the read-only snap/flatpak/apt queries all finish in a few seconds at most, and a
 *    tab that opens knowing nothing about the machine it is showing is worse than one that took a
 *    moment to fill in.
 *
 * The unmount here stands in for a tab switch. It is the same lifecycle event — `{#key tab}`
 * destroys the component either way — without dragging the whole shell into a unit test.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args)
}));

const DiskView = (await import('../../src/lib/DiskView.svelte')).default;
const PackagesView = (await import('../../src/lib/PackagesView.svelte')).default;
const PortsView = (await import('../../src/lib/PortsView.svelte')).default;
const StartupView = (await import('../../src/lib/StartupView.svelte')).default;
const UpdatesView = (await import('../../src/lib/UpdatesView.svelte')).default;

const SOCKET_SCAN = {
	sockets: [
		{
			protocol: 'tcp',
			// Phase 61D: brought to the current `Socket` shape — the list filters on `remote`, which
			// the old `remote_address` field never set, so the row only rendered through the
			// counts line that has since moved to the header.
			local: '0.0.0.0:8080',
			remote: null,
			state: 'listen',
			uid: 1000,
			inode: 12345,
			holders: [],
			identification_attempted: false
		}
	],
	summary: {
		listening: 1,
		total: 1,
		unidentified: 1,
		owned_by_others: 0,
		identified: 0
	},
	tables_unavailable: [],
	current_uid: 1000
};

const STARTUP_REPORT = {
	autostart: [],
	desktop: 'GNOME',
	user_units: [],
	system_units: [],
	unreadable: []
};

const UPDATE_REPORT = {
	apt: [{ name: 'curl', current: '8.5.0', candidate: '8.5.1', origin: 'Ubuntu', status: 'ready' }],
	snaps: [],
	flatpaks: [],
	apt_available: true,
	snap_available: false,
	flatpak_available: false,
	snap_schedule: { next: null, last: null, hold: null },
	context: {
		index_age_seconds: 600,
		unattended_upgrades: false,
		reboot_required: false,
		reboot_required_by: []
	}
};

const SNAP_REPORT = {
	revisions: [
		{
			name: 'brave',
			revision: '658',
			selector: 'brave:658',
			version: '1.92.143',
			channel: 'latest/stable',
			size_bytes: 211_050_496,
			is_active: false
		}
	],
	total_bytes: 211_050_496
};

const DISK_ENTRY = {
	name: 'tester',
	path: '/home/tester',
	kind: 'directory',
	disk_bytes: 8_900_000,
	apparent_bytes: 9_400_000,
	entry_count: 120,
	unreadable: false,
	hard_linked: false,
	excluded_from_total: false,
	child_count: 1
};

const DISK_CHILD = {
	...DISK_ENTRY,
	name: 'Downloads',
	path: '/home/tester/Downloads',
	child_count: 0
};

const DISK_SCAN = {
	summary: {
		root: '/home/tester',
		disk_bytes: 8_900_000,
		apparent_bytes: 9_400_000,
		entries_seen: 120,
		unreadable_count: 0,
		unreadable_examples: [],
		hard_links_deduplicated: 0,
		crossed_mounts_skipped: [],
		cancelled: false
	},
	level: { entry: DISK_ENTRY, children: [DISK_CHILD], breadcrumb: [DISK_ENTRY] },
	complete: true
};

/** Answers each command by name; anything unnamed answers `null`, as an absent result does. */
function respond(answers: Record<string, unknown>) {
	invoke.mockImplementation((command: string) => {
		if (!(command in answers)) return Promise.resolve(null);
		const answer = answers[command];
		if (typeof answer === 'function') return (answer as () => Promise<unknown>)();
		return Promise.resolve(answer);
	});
}

function calls(command: string) {
	return invoke.mock.calls.filter(([name]) => name === command);
}

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

describe('a tab revisit re-renders from memory', () => {
	it('does not re-read the sockets it already read', async () => {
		respond({ scan_sockets: SOCKET_SCAN });

		// Phase 61D: the counts moved into the page header's spec strip, so the row is the proof.
		const first = render(PortsView);
		await waitFor(() => expect(first.container.querySelectorAll('.sockets-table .row')).toHaveLength(1));
		expect(calls('scan_sockets')).toHaveLength(1);

		first.unmount();
		const second = render(PortsView);

		// The list is back immediately, and the backend was not troubled for it a second time.
		expect(second.container.querySelectorAll('.sockets-table .row')).toHaveLength(1);
		expect(calls('scan_sockets')).toHaveLength(1);
	});

	it('does not re-enumerate systemd, nor re-ask whether systemd exists', async () => {
		respond({ startup_available: true, scan_startup: STARTUP_REPORT });

		const first = render(StartupView);
		await waitFor(() => expect(calls('scan_startup')).toHaveLength(1));

		first.unmount();
		render(StartupView);
		// Phase 61C: Refresh moved to the page header, so the revisit is proven by the list itself.
		await screen.findByText(/systemd user units/);

		expect(calls('scan_startup')).toHaveLength(1);
		// The probe is cached too: whether this machine runs systemd cannot change while the
		// app is open, so asking again would be asking a question already answered.
		expect(calls('startup_available')).toHaveLength(1);
	});

	it('keeps the update report the automatic scan already paid for', async () => {
		respond({ updates_available: true, scan_updates: UPDATE_REPORT });

		const first = render(UpdatesView);
		await waitFor(() => expect(screen.getByText('curl')).toBeInTheDocument());

		first.unmount();
		render(UpdatesView);

		expect(await screen.findByText('curl')).toBeInTheDocument();
		expect(calls('scan_updates')).toHaveLength(1);
		expect(calls('updates_available')).toHaveLength(1);
	});

	it('keeps the snap revisions, and does not re-probe the managers', async () => {
		respond({
			package_managers_available: { flatpak: true, snap: true },
			scan_snap_revisions: SNAP_REPORT
		});

		const first = render(PackagesView);
		await waitFor(() => expect(screen.getByText('brave')).toBeInTheDocument());

		first.unmount();
		render(PackagesView);

		expect(await screen.findByText('brave')).toBeInTheDocument();
		expect(calls('scan_snap_revisions')).toHaveLength(1);
		expect(calls('package_managers_available')).toHaveLength(1);
	});

	it('restores the disk tree from the backend rather than from a frontend copy of it', async () => {
		// The one view with no store entry. Its tree can hold millions of nodes and already
		// lives one process down, so mirroring it into the frontend would duplicate hundreds of
		// megabytes to save a call that reads memory and touches no filesystem.
		respond({ list_filesystems: [], scan_disk: DISK_SCAN, last_disk_scan: DISK_SCAN });

		const first = render(DiskView);
		// Phase 31R: the folder `<Select>` opens on a placeholder, not pre-set to Home folder, and
		// `RefreshButton` stays disabled until a first pick is made — picking Home folder itself
		// starts the walk (Phase 31Q), so there is no separate Refresh click to make here.
		await screen.findByText('Downloads');
		await fireEvent.click(await screen.findByRole('combobox', { name: 'Folder to measure' }));
		await fireEvent.click(screen.getByRole('option', { name: 'Home folder' }));
		await waitFor(() => expect(screen.getByText('Downloads')).toBeInTheDocument());

		first.unmount();
		render(DiskView);

		expect(await screen.findByText('Downloads')).toBeInTheDocument();
		expect(calls('last_disk_scan')).toHaveLength(2);
		// Two mounts, one walk. The second mount read what the first one produced.
		expect(calls('scan_disk')).toHaveLength(1);
	});
});

describe('the auto-scan policy', () => {
	it('scans the sockets on mount, because reading /proc/net is instant', async () => {
		respond({ scan_sockets: SOCKET_SCAN });
		render(PortsView);

		await waitFor(() => expect(calls('scan_sockets')).toHaveLength(1));
	});

	it('enumerates startup items on mount, because one systemd query is quick', async () => {
		respond({ startup_available: true, scan_startup: STARTUP_REPORT });
		render(StartupView);

		await waitFor(() => expect(calls('scan_startup')).toHaveLength(1));
	});

	it('walks nothing on mount in the Disk tab', async () => {
		respond({ list_filesystems: [], scan_disk: DISK_SCAN });
		render(DiskView);

		// Phase 31Q: the copy changed from "Nothing measured yet" to an invitation to pick a
		// folder, since picking one now starts the scan on its own rather than needing Refresh.
		expect(await screen.findByText(/select a folder to analyze/i)).toBeInTheDocument();
		expect(calls('scan_disk')).toHaveLength(0);
		// Phase 61D: Refresh is the page header's; the view offers the picker that starts a walk.
		expect(screen.getByRole('combobox', { name: 'Folder to measure' })).toBeInTheDocument();
	});

	it('probes, then scans updates on mount, and does not ask again on a revisit', async () => {
		respond({ updates_available: true, scan_updates: UPDATE_REPORT });

		const first = render(UpdatesView);
		await waitFor(() => expect(calls('scan_updates')).toHaveLength(1));

		first.unmount();
		render(UpdatesView);

		await screen.findByText('curl');
		expect(calls('scan_updates')).toHaveLength(1);
	});

	it('probes, then enumerates snap revisions and unused flatpak refs on mount, once', async () => {
		respond({
			package_managers_available: { flatpak: true, snap: true },
			scan_snap_revisions: SNAP_REPORT,
			scan_flatpak_unused: { user: [], system: [] }
		});

		const first = render(PackagesView);
		await waitFor(() => expect(calls('scan_snap_revisions')).toHaveLength(1));
		await waitFor(() => expect(calls('scan_flatpak_unused')).toHaveLength(1));

		first.unmount();
		render(PackagesView);

		await screen.findByText('brave');
		expect(calls('scan_snap_revisions')).toHaveLength(1);
		expect(calls('scan_flatpak_unused')).toHaveLength(1);
	});
});

describe('what a cached result must not do', () => {
	it('does not answer the next tab visit with a scan a destructive action invalidated', async () => {
		// A store cleared after an action is the whole reason `clear()` exists: once something
		// has been deleted, every figure in the stored result describes a system that is gone.
		respond({ scan_sockets: SOCKET_SCAN });

		const view = render(PortsView);
		await waitFor(() => expect(calls('scan_sockets')).toHaveLength(1));
		view.unmount();

		resetScanStores();
		render(PortsView);

		await waitFor(() => expect(calls('scan_sockets')).toHaveLength(2));
	});
});
