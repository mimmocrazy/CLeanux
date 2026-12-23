/** Phase 64 — the mosaic on Disk usage: every byte of a folder has a tile, and a tile is a size. */
import { describe, expect, it } from 'vitest';
import type { DiskEntry, DiskLevel } from '../../src/lib/types';
import { SMALLER, TILE_LIMIT, cameraAt, partsOf, sceneOf, tileHolding, tonesOf, within } from '../../src/lib/viz/mosaicModel';

const entry = (path: string, disk_bytes: number, more: Partial<DiskEntry> = {}) =>
	({ path, name: path.split('/').pop(), disk_bytes, kind: 'directory', child_count: 1, excluded_from_total: false, ...more }) as DiskEntry;
const level = (path: string, children: DiskEntry[], hidden: { count: number; disk_bytes: number } | null = null) =>
	({ entry: entry(path, 0), breadcrumb: [], children, hidden }) as unknown as DiskLevel;
const many = Array.from({ length: 20 }, (_, i) => entry(`/x/f${i}`, 100 - i));

describe('what is in the field', () => {
	it('keeps the biggest and folds the rest, with what the backend held back', () => {
		const parts = partsOf(level('/x', many, { count: 5, disk_bytes: 50 }));
		expect(parts).toHaveLength(TILE_LIMIT + 1);
		expect(parts.at(-1)).toMatchObject({ id: SMALLER, label: '13 smaller items' });
		expect(parts.reduce((sum, part) => sum + part.bytes, 0)).toBe(many.reduce((sum, e) => sum + e.disk_bytes, 0) + 50);
	});

	it('leaves out what the folder total leaves out', () => {
		const parts = partsOf(level('/x', [entry('/x/a', 5), entry('/x/mount', 900, { excluded_from_total: true }), entry('/x/empty', 0)]));
		expect(parts.map((part) => part.id)).toEqual(['/x/a']);
	});

	it('opens folders that hold something, and nothing else', () => {
		const scene = sceneOf(level('/x', [entry('/x/a', 9), entry('/x/file', 8, { kind: 'file', child_count: 0 }), entry('/x/void', 7, { child_count: 0 }), ...many]));
		const openable = Object.fromEntries(scene.tiles.map((tile) => [tile.id, tile.openable]));
		expect(openable['/x/f0']).toBe(true);
		expect(openable['/x/file'] ?? false).toBe(false);
		expect(openable[SMALLER]).toBe(false);
	});
});

describe('colours', () => {
	it('keeps the ones Home already gave to the parts of a disk', () => {
		const tones = tonesOf([entry('/opt', 99), entry('/var', 5), entry('/home', 3), entry('/usr', 4)]);
		expect([tones.get('/home'), tones.get('/usr'), tones.get('/var')]).toEqual(['home', 'apps', 'docker']);
		expect(['home', 'apps', 'docker']).not.toContain(tones.get('/opt'));
	});

	it('hands each hue out once, then goes grey', () => {
		const tones = [...tonesOf(many).values()];
		expect(new Set(tones.slice(0, 5)).size).toBe(5);
		expect(new Set(tones.slice(5))).toEqual(new Set(['system']));
	});
});

describe('moving into a folder', () => {
	const scene = sceneOf(level('/x', many));

	it('matches by path segment, not by prefix', () => {
		expect(within('/home/ann/a', '/home/ann')).toBe(true);
		expect(within('/home/anna', '/home/ann')).toBe(false);
		expect(within('/etc', '/')).toBe(true);
	});

	it('goes through the tile that holds the folder, or through the folded ones', () => {
		expect(tileHolding(scene, '/x/f1/deep')?.id).toBe('/x/f1');
		expect(tileHolding(scene, '/x/f19')?.id).toBe(SMALLER);
		expect(tileHolding(scene, '/y')).toBeNull();
		expect(tileHolding(scene, '/x')).toBeNull();
	});

	it('starts on the whole field and ends exactly on the tile', () => {
		expect(cameraAt(0.4, 0.2, 0)).toEqual([0, 1]);
		const [start, span] = cameraAt(0.4, 0.2, 1);
		expect(start).toBeCloseTo(0.4);
		expect(span).toBeCloseTo(0.2);
		expect(cameraAt(0, 1, 0.5)).toEqual([0, 1]);
	});
});
