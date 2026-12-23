/**
 * Phase 9 — the sparkline, and what it is not allowed to claim.
 *
 * Almost every test here is about a missing sample. The chart is small, it has no axes, and
 * nobody reads it carefully: whatever shape it draws is what they will believe. A gap drawn as
 * zero is therefore not a cosmetic bug, it is the chart stating a measurement that was never
 * taken.
 */

import { describe, expect, it } from 'vitest';

import {
	missingCount,
	pushSample,
	SPARK_HISTORY,
	scaleFor,
	segments,
	type SparkPoint,
} from '../../src/lib/sparkline';

const box = { width: 100, height: 20 };

function draw(values: SparkPoint[], fixed?: number): string[] {
	return segments(values, box.width, box.height, scaleFor(values, fixed));
}

describe('history', () => {
	it('keeps the most recent samples and drops the oldest', () => {
		let history: SparkPoint[] = [];
		for (let i = 0; i < 5; i += 1) {
			history = pushSample(history, i, 3);
		}
		expect(history).toEqual([2, 3, 4]);
	});

	it('remembers a gap rather than skipping it', () => {
		// Dropping the null would slide the line along as if no time had passed, which is a
		// different and wrong statement about the past.
		const history = pushSample(pushSample([1], null, 5), 3, 5);
		expect(history).toEqual([1, null, 3]);
	});

	it('does not mutate the history it was given', () => {
		const original: SparkPoint[] = [1, 2];
		pushSample(original, 3, 5);
		expect(original).toEqual([1, 2]);
	});

	it('defaults to a window of about a minute at one sample a second', () => {
		expect(SPARK_HISTORY).toBeGreaterThanOrEqual(30);
	});
});

describe('scale', () => {
	it('uses the fixed ceiling when there is a meaningful maximum', () => {
		// CPU is a percentage: pinning the axis at 100 is what makes two rows comparable.
		expect(scaleFor([2, 4], 100)).toEqual({ ceiling: 100, fromData: false });
	});

	it('scales to the peak when there is no absolute maximum', () => {
		const scale = scaleFor([100, 400, 250]);
		expect(scale.ceiling).toBe(400);
		expect(scale.fromData).toBe(true);
	});

	it('says when the ceiling came from the data, so the component can label the peak', () => {
		// A byte chart whose height is self-relative looks identical for 4 KB and 4 GB. The flag
		// is what lets the row print the peak next to it instead of leaving the shape to imply a
		// magnitude it does not have.
		expect(scaleFor([1, 2]).fromData).toBe(true);
	});

	it('never divides by a zero ceiling when everything read zero', () => {
		expect(scaleFor([0, 0, 0]).ceiling).toBeGreaterThan(0);
		expect(draw([0, 0, 0])).toEqual(['0,20 50,20 100,20']);
	});

	it('ignores gaps when looking for the peak', () => {
		expect(scaleFor([null, 50, null]).ceiling).toBe(50);
	});
});

describe('geometry', () => {
	it('spans the full width and puts the newest sample on the right', () => {
		const [line] = draw([0, 50, 100], 100);
		const xs = line.split(' ').map((point) => Number(point.split(',')[0]));
		expect(xs).toEqual([0, 50, 100]);
	});

	it('draws a higher value higher up the box', () => {
		const [line] = draw([0, 100], 100);
		// SVG y grows downwards: 0% sits on the floor at y=20, 100% at the ceiling y=0.
		expect(line).toBe('0,20 100,0');
	});

	it('breaks the line at a gap instead of joining across it', () => {
		// The whole reason this module exists. Two segments, so the component draws two
		// polylines and the missing seconds are visibly missing.
		expect(draw([100, null, 100], 100)).toEqual(['0,0', '100,0']);
	});

	it('produces several segments for several gaps', () => {
		expect(draw([1, 2, null, 3, 4, null, 5], 100)).toHaveLength(3);
	});

	it('a history of nothing but gaps draws nothing at all', () => {
		// Not a flat line along the bottom. There is no measurement to draw.
		expect(draw([null, null, null])).toEqual([]);
	});

	it('keeps a lone measurement between two gaps rather than discarding it', () => {
		const runs = draw([null, 100, null], 100);
		expect(runs).toEqual(['50,0']);
	});

	it('clamps a sample above the ceiling to the top of its own box', () => {
		// 340% CPU on a four-core machine is real. Drawn unclamped it would paint over the row
		// above, which is worse than being visibly pinned at the top.
		const [line] = draw([340], 100);
		expect(line).toBe('0,0');
	});

	it('treats a NaN the daemon slipped through as a gap, not as a point', () => {
		expect(draw([1, Number.NaN, 1], 100)).toHaveLength(2);
	});

	it('draws nothing for an empty history or a zero-sized box', () => {
		expect(draw([])).toEqual([]);
		expect(segments([1, 2], 0, 20, scaleFor([1, 2]))).toEqual([]);
		expect(segments([1, 2], 100, 0, scaleFor([1, 2]))).toEqual([]);
	});
});

describe('what could not be measured', () => {
	it('counts the gaps so the row can say how much of the window is missing', () => {
		expect(missingCount([1, null, 2, null, null])).toBe(3);
		expect(missingCount([1, 2])).toBe(0);
	});

	it('counts a NaN as missing too', () => {
		expect(missingCount([Number.NaN])).toBe(1);
	});
});
