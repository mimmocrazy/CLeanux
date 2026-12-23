/**
 * Phase 8 — the disk usage viewer, from the outside.
 *
 * Two things are being checked here, and they are the same thing twice:
 *
 * 1. Every figure the walk could not measure — an unreadable folder, another filesystem, a
 *    second hard link — is visible on screen. A total that quietly omits them is a false
 *    statement about the disk, which is the one thing this project must not make.
 * 2. Failures render as failures. `status` and `error` are separate variables, and a failure
 *    written into the success line is the Phase 7 bug this suite exists to keep out.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args),
}));

const DiskView = (await import('../../src/lib/DiskView.svelte')).default;
// Phase 51: list_filesystems moved behind the shared, session-length `filesystemsScan`
// store, so — like every other ScanStore-backed view's tests — this file must clear it
// between tests, or a result cached by one test would make the next test's `invoke` mock
// go unread.
const { resetScanStores } = await import('../../src/lib/stores/scans.svelte');

const FILESYSTEMS = [
	{
		mount_point: '/',
		source: '/dev/nvme0n1p2',
		fs_type: 'ext4',
		// Phase 20 moved the three figures into an optional `capacity`, so a mount that will not
		// answer `statvfs` can be listed as unmeasured instead of being dropped.
		capacity: {
			total_bytes: 500_000_000_000,
			available_bytes: 120_000_000_000,
			used_bytes: 380_000_000_000,
		},
	},
];

function entry(overrides: Record<string, unknown> = {}) {
	return {
		name: 'Downloads',
		path: '/home/tester/Downloads',
		kind: 'directory',
		disk_bytes: 4_096_000,
		apparent_bytes: 4_090_000,
		entry_count: 12,
		unreadable: false,
		hard_linked: false,
		excluded_from_total: false,
		child_count: 3,
		...overrides,
	};
}

const ROOT = entry({
	name: 'tester',
	path: '/home/tester',
	disk_bytes: 9_000_000,
	apparent_bytes: 8_900_000,
	entry_count: 40,
	child_count: 2,
});

function scan(overrides: Record<string, unknown> = {}, summaryOverrides: Record<string, unknown> = {}) {
	return {
		summary: {
			root: '/home/tester',
			disk_bytes: 9_000_000,
			apparent_bytes: 8_900_000,
			entries_seen: 40,
			unreadable_count: 0,
			unreadable_examples: [],
			hard_links_deduplicated: 0,
			crossed_mounts_skipped: [],
			cancelled: false,
			...summaryOverrides,
		},
		level: {
			entry: ROOT,
			children: [entry(), entry({ name: 'Videos', path: '/home/tester/Videos', disk_bytes: 2_000_000 })],
			breadcrumb: [ROOT],
		},
		complete: true,
		...overrides,
	};
}

/** Answers every command the view issues, with per-test overrides on top. */
function respond(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return typeof value === 'function' ? value() : Promise.resolve(value);
		}
		switch (command) {
			case 'list_filesystems':
				return Promise.resolve(FILESYSTEMS);
			case 'scan_disk':
				return Promise.resolve(scan());
			case 'disk_scan_progress':
				return Promise.resolve([0, 0]);
			default:
				return Promise.resolve(null);
		}
	});
}

/**
 * Renders the view and starts a walk.
 *
 * Phase 18C stopped this tab from measuring on mount: walking a home directory is the most
 * expensive thing the app does, and doing it unasked — then again on every return to the tab —
 * is work nobody requested. So the tests ask for the walk in the one place the user does, and
 * everything downstream of the walk is unchanged.
 *
 * Phase 31R: the folder `<Select>` opens on a real placeholder now, not pre-set to Home folder,
 * and `RefreshButton` stays disabled until a first pick is made — so "asks for the walk" is
 * choosing Home folder from the picker, which (since Phase 31Q) starts the scan on its own,
 * rather than a bare Refresh click on an already-selected root.
 */
async function renderAndScan() {
	render(DiskView);
	await fireEvent.click(await screen.findByRole('combobox', { name: 'Folder to measure' }));
	await fireEvent.click(screen.getByRole('option', { name: 'Home folder' }));
}

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

describe('what the viewer shows before it is asked to measure', () => {
	// Phase 18C reversed this: the mount asks the backend what it already holds, which touches
	// no filesystem, and measures nothing until told to.
	it('restores the backend\u2019s last walk on mount rather than starting a new one', async () => {
		respond({ last_disk_scan: () => Promise.resolve(scan()) });
		render(DiskView);

		expect(await screen.findByText('Downloads')).toBeTruthy();
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('last_disk_scan'));
		expect(invoke).not.toHaveBeenCalledWith('scan_disk', expect.anything());
	});

	it('shows an empty state, not a walk, when the backend holds nothing', async () => {
		respond();
		render(DiskView);

		// Phase 31Q: the copy changed from "Nothing measured yet" to an invitation to pick a
		// folder, since picking one now starts the scan on its own rather than needing Refresh.
		expect(await screen.findByText(/select a folder to analyze/i)).toBeTruthy();
		expect(invoke).not.toHaveBeenCalledWith('scan_disk', expect.anything());
	});

	it('measures when the user asks', async () => {
		respond();
		await renderAndScan();

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_disk', expect.anything()));
	});

	it('shows how full each filesystem is', async () => {
		respond();
		render(DiskView);

		const meter = await screen.findByRole('meter');
		expect(meter.getAttribute('aria-valuenow')).toBe('76');
		expect(screen.getByText(/free of/).textContent).toContain('111.8 GB free of 465.7 GB');
	});
});

describe('a completed scan', () => {
	it('lists the children with their sizes', async () => {
		respond();
		await renderAndScan();


		expect(await screen.findByText('Downloads')).toBeTruthy();
		expect(screen.getByText('Videos')).toBeTruthy();
		expect(screen.getByText(/3.9 MB/)).toBeTruthy();
	});

	it('reports disk usage and apparent size as different numbers', async () => {
		respond();
		await renderAndScan();


		const line = await screen.findByText(/on disk/);
		expect(line.textContent).toContain('apparent size');
		expect(line.textContent).toContain('Deleting frees the first figure');
	});
});

/**
 * Phase 18B moved these four sentences out of loose paragraphs and into the summary card,
 * where each is behind its own pill. The claim under test is unchanged — every figure the
 * walk could not measure is still on screen and still says why it matters — so these tests
 * keep their names and their exact expected wording, and gain the click that reaches it.
 * See docs/phases/phase-18b.md for why a click was judged acceptable and a hover was not.
 */
describe('what the scan could not measure is on screen', () => {
	it('names the folders it could not read', async () => {
		respond({
			scan_disk: () =>
				Promise.resolve(
					scan({}, {
						unreadable_count: 3,
						unreadable_examples: ['/home/tester/.gvfs'],
					})
				),
		});
		await renderAndScan();

		// Phase 61D: the caveats are footnotes, always visible — nothing to open first.
		const notice = await screen.findByText(/3 folders could not be read/);
		expect(notice.textContent).toContain('/home/tester/.gvfs');
	});

	it('says nothing about unreadable folders when there were none', async () => {
		respond();
		await renderAndScan();

		await screen.findByText('Downloads');

		expect(screen.queryByText(/could not be read/)).toBeNull();
		expect(screen.queryByRole('button', { name: /unreadable/ })).toBeNull();
	});

	it('says which folders were on another filesystem', async () => {
		respond({
			scan_disk: () =>
				Promise.resolve(scan({}, { crossed_mounts_skipped: ['/home/tester/backup'] })),
		});
		await renderAndScan();

		expect(await screen.findByText(/on another filesystem/)).toBeTruthy();
	});

	it('says when a file was counted once under several names', async () => {
		respond({
			scan_disk: () => Promise.resolve(scan({}, { hard_links_deduplicated: 4 })),
		});
		await renderAndScan();

		expect(await screen.findByText(/4 files have more than one name/)).toBeTruthy();
	});
});

describe('a cancelled scan', () => {
	it('is labelled partial and cannot be deleted from', async () => {
		respond({
			scan_disk: () => Promise.resolve(scan({ complete: false }, { cancelled: true })),
		});
		await renderAndScan();


		// Phase 61D: a check-first callout, announced as a status — it forbids an action rather
		// than reporting a failure.
		const notice = await screen.findByText(/totals below are incomplete/);
		expect(notice.closest('[role="status"]')).not.toBeNull();
		expect(notice.closest('.callout')?.classList.contains('warn')).toBe(true);

		await fireEvent.click(screen.getByLabelText('Select Downloads'));
		const deleteButton = screen.getByRole('button', { name: 'Delete selected…' });
		expect((deleteButton as HTMLButtonElement).disabled).toBe(true);
	});
});

describe('drilling down', () => {
	it('asks the backend for the level instead of walking the disk again', async () => {
		const child = entry({ name: 'iso', path: '/home/tester/Downloads/iso', child_count: 0 });
		respond({
			disk_children: () =>
				Promise.resolve({
					entry: entry(),
					children: [child],
					breadcrumb: [ROOT, entry()],
				}),
		});
		await renderAndScan();

		await fireEvent.click(await screen.findByRole('button', { name: 'Downloads' }));

		expect(await screen.findByText('iso')).toBeTruthy();
		expect(invoke).toHaveBeenCalledWith('disk_children', { path: '/home/tester/Downloads' });
		// One walk, and only one: opening a folder must not re-measure anything.
		expect(invoke.mock.calls.filter(([command]) => command === 'scan_disk')).toHaveLength(1);
	});
});

describe('deleting', () => {
	it('shows the full path in the confirmation and deletes nothing until it is confirmed', async () => {
		const deleted = vi.fn(() => Promise.resolve('Deleted 1 item(s), freeing 4096000 bytes'));
		respond({ delete_disk_items: deleted });
		await renderAndScan();

		await fireEvent.click(await screen.findByLabelText('Select Downloads'));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete selected…' }));

		expect(screen.getByText('/home/tester/Downloads')).toBeTruthy();
		expect(deleted).not.toHaveBeenCalled();

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(deleted).not.toHaveBeenCalled();
	});

	// The dialog's own confirm control is `HoldToDeleteButton` (Phase 27's destructive-friction
	// rule: this is the one dialog that can reach a user's own uncatalogued files, so it gets
	// hold-to-delete, not a single click) — confirming here means holding it down long enough for
	// its internal timer to fire, the same pattern `PurgeConfirmDialog.test.ts` uses.

	it('renders a successful deletion as a status', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		respond({
			delete_disk_items: () => Promise.resolve('Deleted 1 item(s), freeing 4096000 bytes'),
		});
		await renderAndScan();

		await fireEvent.click(await screen.findByLabelText('Select Downloads'));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete selected…' }));
		await fireEvent.mouseDown(screen.getByRole('button', { name: 'Hold to delete' }));
		await vi.advanceTimersByTimeAsync(3500);

		const done = await screen.findByText(/freeing 3\.9 MB/);
		expect(done.className).toContain('status');
		expect(done.className).not.toContain('error');
		vi.useRealTimers();
	});

	it('renders a refusal as an error, never as a status', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		respond({
			delete_disk_items: () =>
				Promise.reject('nothing was deleted: every item was outside your home directory'),
		});
		await renderAndScan();

		await fireEvent.click(await screen.findByLabelText('Select Downloads'));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete selected…' }));
		await fireEvent.mouseDown(screen.getByRole('button', { name: 'Hold to delete' }));
		await vi.advanceTimersByTimeAsync(3500);

		const failure = await screen.findByText(/outside your home directory/);
		expect(failure.className).toContain('error');
		expect(failure.className).not.toContain('status');
		expect(screen.queryByRole('status')).toBeNull();
		vi.useRealTimers();
	});

	it('re-measures after a deletion, because the stored sizes are now wrong', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		respond({
			delete_disk_items: () => Promise.resolve('Deleted 1 item(s), freeing 4096000 bytes'),
		});
		await renderAndScan();

		await fireEvent.click(await screen.findByLabelText('Select Downloads'));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete selected…' }));
		await fireEvent.mouseDown(screen.getByRole('button', { name: 'Hold to delete' }));
		await vi.advanceTimersByTimeAsync(3500);

		await waitFor(() =>
			expect(invoke.mock.calls.filter(([command]) => command === 'scan_disk').length).toBe(2)
		);
		vi.useRealTimers();
	});
});

describe('a failed scan', () => {
	it('reports the failure and shows no totals from a walk that did not happen', async () => {
		respond({ scan_disk: () => Promise.reject('/home/tester does not exist') });
		await renderAndScan();


		const failure = await screen.findByText(/does not exist/);
		expect(failure.getAttribute('role')).toBe('alert');
		expect(screen.queryByText(/on disk/)).toBeNull();
	});

	it('keeps working when the mount table cannot be read', async () => {
		respond({ list_filesystems: () => Promise.reject('permission denied') });
		render(DiskView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));

		// Losing the capacity bars costs context, not the feature — and it is not an error to
		// put in front of a user who can still scan.
		expect(screen.queryByRole('alert')).toBeNull();
		// Phase 61D: Refresh is the shell header's; the view's own control is the folder picker.
		expect(screen.getByRole('combobox', { name: 'Folder to measure' })).toBeTruthy();
	});
});
