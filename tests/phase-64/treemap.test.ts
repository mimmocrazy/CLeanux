import { describe, expect, it } from 'vitest';
import { flow, rowsOf, tileAt, type Rect } from '../../src/lib/viz/treemap';

const box: Rect = { x: 0, y: 0, w: 600, h: 400 };
const area = (r: Rect) => r.w * r.h;
const overlap = (a: Rect, b: Rect) =>
	Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
	Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

describe('phase 64: treemap', () => {
	const sizes = [3, 60, 25, 8, 1, 14, 0];
	const rows = rowsOf(sizes, box.w, box.h);

	it('gives every tile the area its size deserves, inside the box and without overlaps', () => {
		const tiles = flow(rows, sizes, box);
		const total = sizes.reduce((a, b) => a + b, 0);
		tiles.forEach((t, i) => {
			expect(area(t)).toBeCloseTo((sizes[i] / total) * area(box), 3);
			expect(t.x).toBeGreaterThanOrEqual(-1e-6);
			expect(t.x + t.w).toBeLessThanOrEqual(box.w + 1e-6);
			expect(t.y + t.h).toBeLessThanOrEqual(box.h + 1e-6);
			tiles.slice(i + 1).forEach((u) => expect(overlap(t, u)).toBeLessThan(1e-6));
		});
	});

	it('keeps tiles readable rather than slivers', () => {
		const even = [10, 9, 8, 7, 6, 5];
		for (const t of flow(rowsOf(even, 600, 400), even, box)) {
			expect(Math.max(t.w / t.h, t.h / t.w)).toBeLessThan(2.6);
		}
	});

	it('hands a deleted tile’s room to its neighbours without reshuffling them', () => {
		const before = flow(rows, sizes, box);
		const gone = [...sizes];
		gone[2] = 0;
		const after = flow(rows, gone, box);
		expect(area(after[2])).toBe(0);
		expect(after.reduce((s, t) => s + area(t), 0)).toBeCloseTo(area(box), 3);
		expect(after[1].x).toBe(before[1].x);
		expect(after[1].y).toBe(before[1].y);
	});

	it('draws nothing for nothing', () => {
		expect(rowsOf([], 10, 10)).toEqual([]);
		expect(rowsOf([0, 0], 10, 10)).toEqual([]);
		expect(rowsOf([1], 0, 10)).toEqual([]);
	});

	it('finds the tile under the pointer', () => {
		const tiles = flow(rows, sizes, box);
		const t = tiles[5];
		expect(tileAt(tiles, t.x + t.w / 2, t.y + t.h / 2)).toBe(5);
		expect(tileAt(tiles, -5, -5)).toBe(-1);
	});
});
