/**
 * Phase 52, bug 5 — opening a row is guarded by a generation counter, the same
 * capture-before-await, apply-only-if-still-current pattern `processRefresh.svelte.ts`
 * established (Phase 42).
 *
 * Before this phase `open()` wrote its `disk_children` response straight into `level` with no
 * staleness check. Opening one row and then a different one, in quick succession, could let the
 * first (slower) response land *after* the second (faster) one and silently overwrite it — the
 * tree on screen would stop matching the last thing the user actually opened.
 *
 * `expand()` — `DiskTree`'s per-path chevron expand — does not have this bug and is not touched
 * here: its results land in `DiskTree.svelte`'s own `cache`, keyed by path, so two concurrent
 * expansions can never clobber each other.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args)
}));
const toastError = vi.fn();
vi.mock('../../src/lib/toasts.svelte', () => ({
	toasts: { error: toastError, success: vi.fn() }
}));

const DiskView = (await import('../../src/lib/DiskView.svelte')).default;
const { resetScanStores } = await import('../../src/lib/stores/scans.svelte');

const FILESYSTEMS = [
	{
		mount_point: '/',
		source: '/dev/nvme0n1p2',
		fs_type: 'ext4',
		capacity: { total_bytes: 500_000_000_000, available_bytes: 120_000_000_000, used_bytes: 380_000_000_000 }
	}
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
		...overrides
	};
}

const ROOT = entry({
	name: 'tester',
	path: '/home/tester',
	disk_bytes: 9_000_000,
	apparent_bytes: 8_900_000,
	entry_count: 40,
	child_count: 2
});

const DOWNLOADS = entry();
const VIDEOS = entry({ name: 'Videos', path: '/home/tester/Videos', disk_bytes: 2_000_000 });

function scan() {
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
			cancelled: false
		},
		level: { entry: ROOT, children: [DOWNLOADS, VIDEOS], breadcrumb: [ROOT] },
		complete: true
	};
}

/** A promise this test can settle on its own schedule. */
function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function levelFor(childEntry: ReturnType<typeof entry>, grandchildName: string) {
	return {
		entry: childEntry,
		children: [entry({ name: grandchildName, path: `${childEntry.path}/${grandchildName}`, child_count: 0 })],
		breadcrumb: [ROOT, childEntry]
	};
}

async function renderAndScan() {
	invoke.mockImplementation((command: string) => {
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
	render(DiskView);
	await fireEvent.click(await screen.findByRole('combobox', { name: 'Folder to measure' }));
	await fireEvent.click(screen.getByRole('option', { name: 'Home folder' }));
	await screen.findByText('Downloads');
}

beforeEach(() => {
	invoke.mockReset();
	toastError.mockReset();
	resetScanStores();
});

describe('opening rows in quick succession', () => {
	it('keeps the result of the last-opened row even if the first-opened one resolves later', async () => {
		await renderAndScan();

		const downloadsChildren = deferred<unknown>();
		const videosChildren = deferred<unknown>();
		invoke.mockImplementation((command: string, args?: { path?: string }) => {
			if (command === 'disk_children') {
				return args?.path === DOWNLOADS.path ? downloadsChildren.promise : videosChildren.promise;
			}
			return Promise.resolve(null);
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Downloads' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Videos' }));

		// The slower call (Downloads, opened first) resolves last.
		downloadsChildren.resolve(levelFor(DOWNLOADS, 'stale-child'));
		videosChildren.resolve(levelFor(VIDEOS, 'fresh-child'));

		await screen.findByText('fresh-child');
		expect(screen.queryByText('stale-child')).toBeNull();
	});

	it('does not toast a failure from a superseded open', async () => {
		await renderAndScan();

		const downloadsChildren = deferred<unknown>();
		const videosChildren = deferred<unknown>();
		invoke.mockImplementation((command: string, args?: { path?: string }) => {
			if (command === 'disk_children') {
				return args?.path === DOWNLOADS.path ? downloadsChildren.promise : videosChildren.promise;
			}
			return Promise.resolve(null);
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Downloads' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Videos' }));

		videosChildren.resolve(levelFor(VIDEOS, 'fresh-child'));
		await screen.findByText('fresh-child');

		// The superseded Downloads call now fails — it must not raise a toast over a view that
		// has already moved on to what the user opened next.
		downloadsChildren.reject(new Error('boom'));
		await downloadsChildren.promise.catch(() => {});
		await Promise.resolve();

		expect(toastError).not.toHaveBeenCalled();
	});
});
