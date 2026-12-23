/**
 * Free space follows what the app has just done.
 *
 * The mount table was read once per session, so after a cleanup "Can be freed" fell to nothing
 * and "Free" stayed where it was, until the app was closed. The folders on the slab grew back by
 * the same amount, because the scan they come from still counted what had just been deleted.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiskEntry, DiskScan, Filesystem } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const { filesystemsScan, refreshFilesystems, resetScanStores } = await import('../../src/lib/stores/scans.svelte');
const { cleanupOrchestration } = await import('../../src/lib/stores/cleanupOrchestration.svelte');
const { diskShape } = await import('../../src/lib/stores/diskShape.svelte');
const { diskModelFor } = await import('../../src/lib/viz/diskModel');

const GB = 1_000_000_000;
const CACHE = { name: 'uv', path: '/home/sam/.cache/uv', size_bytes: 6 * GB, original_path: null, deleted_at: null };
const EMPTY = { cache: [], trash: [], apt_archives: [] };

const disk = (used: number): Filesystem[] => [
	{
		mount_point: '/',
		source: '/dev/sda1',
		fs_type: 'ext4',
		medium_label: 'SSD',
		capacity: { total_bytes: 100 * GB, used_bytes: used * GB, available_bytes: (100 - used) * GB }
	}
];

const folder = (path: string, gb: number): DiskEntry => ({
	name: path.slice(1),
	path,
	kind: 'directory',
	disk_bytes: gb * GB,
	apparent_bytes: gb * GB,
	entry_count: 1,
	unreadable: false,
	hard_linked: false,
	excluded_from_total: false,
	child_count: 1
});

const scan = {
	summary: { root: '/' },
	level: { entry: folder('/', 50), children: [folder('/home', 40), folder('/usr', 10)], breadcrumb: [] },
	complete: true
} as unknown as DiskScan;

const free = () => filesystemsScan.result?.[0].capacity?.available_bytes;

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
	diskShape.reset();
});

describe('the mount table is read again', () => {
	it('after a cleanup, so Free grows by what was deleted', async () => {
		let used = 50;
		invoke.mockImplementation(async (command: string) => {
			if (command === 'list_filesystems') return disk(used);
			if (command === 'scan_cleanup') return EMPTY;
			if (command === 'delete_cleanup_items') {
				used = 44;
				return 'Deleted 1 item(s)';
			}
		});
		await refreshFilesystems();
		expect(free()).toBe(50 * GB);
		cleanupOrchestration.requestCleanupDelete([{ category: 'cache', items: [CACHE] }]);
		await cleanupOrchestration.confirmCleanupDelete();
		expect(free()).toBe(56 * GB);
	});

	it('keeps the last reading when the new one fails or says nothing', async () => {
		invoke.mockResolvedValueOnce(disk(50));
		await refreshFilesystems();
		invoke.mockRejectedValueOnce('no answer');
		await refreshFilesystems();
		expect(free()).toBe(50 * GB);
		invoke.mockResolvedValueOnce(undefined);
		await refreshFilesystems();
		expect(free()).toBe(50 * GB);
		expect(filesystemsScan.pending).toBe(false);
	});

	it('never lets a slower, older reading replace a newer one', async () => {
		let answer: (value: Filesystem[]) => void = () => {};
		invoke.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
		const slow = refreshFilesystems();
		invoke.mockResolvedValueOnce(disk(44));
		await refreshFilesystems();
		answer(disk(50));
		await slow;
		expect(free()).toBe(56 * GB);
	});
});

describe('the folders on the slab', () => {
	const homeOf = (used: number, items: (typeof CACHE)[], removed: (typeof CACHE)[]) => {
		const fs = disk(used);
		const model = diskModelFor(fs[0], fs, [{ key: 'cache', tone: 'cache', items }], scan, true, new Map(), removed);
		return model?.bands.find(({ id }) => id === 'used:/home')?.bytes;
	};

	it('do not grow back by what was deleted after the scan', () => {
		expect(homeOf(50, [CACHE], [])).toBe(34 * GB);
		expect(homeOf(44, [], [CACHE])).toBe(34 * GB);
	});

	it('count a cache that came back once', () => {
		expect(homeOf(45, [{ ...CACHE, size_bytes: GB }], [CACHE])).toBe(34 * GB);
	});

	it('remember only what the backend confirmed', async () => {
		invoke.mockImplementation(async (command: string) => {
			if (command === 'delete_cleanup_items') throw 'refused';
			return null;
		});
		cleanupOrchestration.requestCleanupDelete([{ category: 'cache', items: [CACHE] }]);
		await cleanupOrchestration.confirmCleanupDelete();
		expect(diskShape.removed).toEqual([]);

		invoke.mockImplementation(async (command: string) => (command === 'delete_cleanup_items' ? 'Deleted' : null));
		cleanupOrchestration.requestCleanupDelete([{ category: 'cache', items: [CACHE] }]);
		await cleanupOrchestration.confirmCleanupDelete();
		expect(diskShape.removed.map(({ path }) => path)).toEqual([CACHE.path]);
	});

	it('forget a deletion once a later walk has measured the disk without it', () => {
		diskShape.forget([CACHE]);
		const goneBefore = diskShape.removed;
		diskShape.forget([{ ...CACHE, path: '/home/sam/.cache/pip' }]);
		diskShape.scanned(goneBefore);
		expect(diskShape.removed.map(({ path }) => path)).toEqual(['/home/sam/.cache/pip']);
	});
});
