import { describe, expect, it } from 'vitest';
import { PROUD, camera, layoutSlab, type SlabBand } from '../../src/lib/viz/slab';

const stage = { x: 0, y: 100, w: 1000, h: 200 };
const bands: SlabBand[] = [
	{ id: 'used', pieces: [{ id: 'used', bytes: 400 }] },
	{ id: 'freed', proud: true, pieces: [{ id: 'a', bytes: 6 }, { id: 'b', bytes: 4 }] }
];
const rest = [
	{ id: 'free', bytes: 540 },
	{ id: 'reserved', bytes: 50 }
];
const at = (zoom: number, b = bands) => layoutSlab(1000, b, rest, 'freed', zoom, stage);

describe('phase 64: the slab', () => {
	it('shows the whole disk to scale when it stands back', () => {
		const { bands: drawn, rest: tail } = at(0);
		expect(drawn[0].x).toBe(0);
		expect(drawn[0].w).toBeCloseTo(400, -1);
		expect(drawn[1].x).toBeCloseTo(400, 5);
		expect(tail[1].x + tail[1].w).toBe(1000);
	});

	it('fills the width with the slice when it moves in', () => {
		const { bands: drawn, pieces, rest: tail } = at(1);
		expect(drawn.map((b) => b.id)).toEqual(['freed']);
		expect(drawn[0].x).toBeCloseTo(0, 5);
		expect(drawn[0].w).toBeCloseTo(1000, 5);
		expect(pieces.map((p) => p.id)).toEqual(['a', 'b']);
		expect(pieces[0].w / 1000).toBeCloseTo(0.6, 2);
		expect(tail).toEqual([]);
	});

	it('moves in steadily: equal steps of the camera multiply the scale equally', () => {
		const span = (z: number) => camera(1000, { at: 400, size: 10 }, z).span;
		expect(span(0.25) / span(0.5)).toBeCloseTo(span(0.5) / span(0.75), 6);
	});

	it('keeps the slice inside the frame all the way', () => {
		for (let z = 0; z <= 1.0001; z += 0.05) {
			const { from, span } = camera(1000, { at: 400, size: 10 }, z);
			expect(from).toBeLessThanOrEqual(400 + 1e-6);
			expect(from + span).toBeGreaterThanOrEqual(410 - 1e-6);
		}
	});

	it('lets a sliver stand proud and a wide slice sit flush', () => {
		const freed = (z: number) => at(z).bands.find((b) => b.id === 'freed')!;
		expect(freed(0).h).toBeCloseTo(200 + 2 * PROUD, 5);
		expect(freed(1).h).toBe(200);
	});

	it('lifts a selected piece off the base line of the others', () => {
		const lifted: SlabBand[] = [bands[0], { ...bands[1], pieces: [{ id: 'a', bytes: 6, lift: 1 }, { id: 'b', bytes: 4 }] }];
		const [a, b] = at(1, lifted).pieces;
		expect(a.y).toBeLessThan(b.y);
		expect(a.y + a.h).toBeCloseTo(b.y + b.h, 5);
	});

	it('rounds only the ends of the slab generously', () => {
		const [a, b] = at(1).pieces;
		expect(a.left).toBeGreaterThan(b.left);
		expect(b.right).toBeGreaterThan(a.right);
	});

	it('draws nothing for an unknown disk', () => {
		expect(layoutSlab(0, [], [], 'freed', 0, stage)).toEqual({ bands: [], pieces: [], rest: [] });
	});
});
