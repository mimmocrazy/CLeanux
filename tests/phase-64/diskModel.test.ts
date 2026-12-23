import { describe, expect, it } from 'vitest';
import { FREED, cleanupGroupsFor, diskModelFor, mountOf, piecesFor } from '../../src/lib/viz/diskModel';
import type { CleanupReport, DiskScan, Filesystem } from '../../src/lib/types';

const GB = 1024 ** 3;
const item = (path: string, gb: number) => ({
	name: path.split('/').pop()!,
	path,
	size_bytes: gb * GB,
	original_path: null,
	deleted_at: null
});
const fs = (mount_point: string, total: number, used: number, available: number): Filesystem =>
	({
		mount_point,
		source: '/dev/x',
		fs_type: 'ext4',
		medium_label: 'SSD',
		capacity: { total_bytes: total * GB, used_bytes: used * GB, available_bytes: available * GB }
	}) as Filesystem;
const report: CleanupReport = {
	cache: [item('/home/u/.cache/a', 2), item('/home/u/.cache/b', 5)],
	trash: [item('/home/u/.local/share/Trash/files/c', 1)],
	apt_archives: [item('/var/cache/apt/archives/d.deb', 1)]
};
const scan = (root: string, children: [string, number][], complete = true): DiskScan =>
	({
		summary: { root },
		complete,
		level: {
			entry: {},
			breadcrumb: [],
			children: children.map(([path, gb]) => ({
				path,
				name: path.split('/').pop(),
				disk_bytes: gb * GB,
				excluded_from_total: false
			}))
		}
	}) as unknown as DiskScan;
const sum = (list: { bytes: number }[]) => list.reduce((s, b) => s + b.bytes, 0);

describe('phase 64: the disk as parts', () => {
	const root = fs('/', 100, 60, 35);
	const groups = cleanupGroupsFor(report);

	it('adds up to the disk, to the byte', () => {
		const model = diskModelFor(root, [root], groups)!;
		expect(sum(model.bands) + sum(model.rest)).toBe(100 * GB);
		expect(model.bands.map((b) => b.label)).toEqual(['In use', 'Can be freed']);
		expect(model.rest.map((r) => r.bytes / GB)).toEqual([35, 5]);
		expect(model.measured).toBe(false);
	});

	it('names folders only from a scan of this disk, without counting what can be freed twice', () => {
		const model = diskModelFor(root, [root], groups, scan('/', [['/home', 30], ['/usr', 12], ['/var', 6], ['/opt', 1]]))!;
		expect(model.measured).toBe(true);
		expect(model.bands.map((b) => [b.label, Math.round(b.bytes / GB)])).toEqual([
			['Home folder', 22],
			['Apps and system', 12],
			['App and system data', 5],
			['Everything else', 12],
			['Can be freed', 9]
		]);
		expect(sum(model.bands) + sum(model.rest)).toBe(100 * GB);
	});

	it('does not trust a cancelled scan, a scan of another disk, or one that claims too much', () => {
		const other = fs('/data', 50, 10, 40);
		const one = (s: DiskScan) => diskModelFor(root, [root, other], groups, s)!.measured;
		expect(one(scan('/', [['/home', 30]], false))).toBe(false);
		expect(one(scan('/data', [['/data/x', 5]]))).toBe(false);
		expect(one(scan('/', [['/home', 90]]))).toBe(false);
	});

	it('leaves out what sits on another disk', () => {
		const home = fs('/home', 200, 100, 100);
		const model = diskModelFor(root, [root, home], groups)!;
		expect(model.bands.find((b) => b.id === FREED)!.pieces.map((p) => p.id)).toEqual([
			'apt_archives:/var/cache/apt/archives/d.deb'
		]);
	});

	it('never lets what can be freed exceed what is in use', () => {
		const small = fs('/', 100, 4, 96);
		const model = diskModelFor(small, [small], groups)!;
		expect(sum(model.bands)).toBeCloseTo(4 * GB, 0);
		expect(sum(model.bands) + sum(model.rest)).toBeCloseTo(100 * GB, 0);
	});

	it('is unknown while the size of the disk is unknown', () => {
		expect(diskModelFor(null, [], groups)).toBeNull();
		expect(diskModelFor({ ...root, capacity: null }, [root], groups)).toBeNull();
	});

	it('folds the smallest items instead of dropping them', () => {
		const items = Array.from({ length: 100 }, (_, i) => item(`/home/u/.cache/${i}`, i + 1));
		const pieces = piecesFor([{ key: 'cache', tone: 'cache', items }], 10);
		expect(pieces).toHaveLength(11);
		expect(pieces.at(-1)!.label).toBe('90 smaller items');
		expect(pieces.at(-1)!.members).toHaveLength(90);
		expect(sum(pieces)).toBe(items.reduce((s, i) => s + i.size_bytes, 0));
	});

	it('finds the disk a path is on by whole folder names', () => {
		const all = [fs('/', 1, 1, 0), fs('/home', 1, 1, 0)];
		expect(mountOf('/home/u', all)).toBe('/home');
		expect(mountOf('/homestead', all)).toBe('/');
	});
});
