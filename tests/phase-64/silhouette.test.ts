/**
 * Phase 64 — `Silhouette`, the one shape behind every reading on Home.
 *
 * It replaced the line charts of phases 23B and 61D.3. What those two pinned about honesty is
 * pinned here: one ceiling for both directions, nothing drawn across a sample nobody took, no dot
 * on a reading that is not there, and the statement in words for assistive technology.
 */
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import Silhouette from '../../src/lib/Silhouette.svelte';
import { smoothLine } from '../../src/lib/sparkline';

const format = (value: number) => `${value} B/s`;
const HEIGHT = 80;
const draw = (props: Record<string, unknown>) =>
	render(Silhouette, { props: { top: [10, 20, 30], label: 'Processor', height: HEIGHT, ...props } as never }).container;
const root = (c: HTMLElement) => c.querySelector<HTMLElement>('.silhouette')!;
const lines = (c: HTMLElement, below = false) => [...c.querySelectorAll(below ? 'path.line.quiet' : 'path.line:not(.quiet)')];
const caption = (c: HTMLElement) => c.querySelector('.caption')?.textContent ?? null;

/** Every point a path passes through: where it starts and the end of each curve. */
function through(path: Element): [number, number][] {
	return path
		.getAttribute('d')!
		.match(/[MC][^MCLZ]+/g)!
		.map((step) => step.slice(1).trim().split(/[\s,]+/).map(Number).slice(-2) as [number, number]);
}

describe('the scale', () => {
	it('is one for both directions, so a trickle is not as tall as a torrent', () => {
		const c = draw({ top: [10, 100], bottom: [400, 50], format });
		expect(root(c).dataset.testid).toBe('mirror-chart');
		expect(Number(root(c).dataset.ceiling)).toBeGreaterThanOrEqual(400);
		expect(caption(c)).toBe(`up to ${root(c).dataset.ceiling} B/s`);
	});

	it('draws equal values at equal distances from the axis', () => {
		const c = draw({ bottom: [10, 20, 30] });
		const above = through(lines(c)[0]);
		const below = through(lines(c, true)[0]);
		above.forEach(([, y], i) => expect(y + below[i][1]).toBeCloseTo(HEIGHT, 1));
		for (const [, y] of above) expect(y).toBeLessThan(HEIGHT / 2);
	});

	it('has a floor, so a quiet link is drawn quiet', () => {
		const c = draw({ top: [1, 2], bottom: [0, 1], minCeiling: 1024, format });
		expect(root(c).dataset.ceiling).toBe('1024');
		for (const [, y] of through(lines(c)[0])) expect(HEIGHT / 2 - y).toBeLessThan(3);
	});

	it('does not name a ceiling that is fixed', () => {
		expect(caption(draw({ max: 100, format }))).toBeNull();
	});
});

describe('a sample nobody took', () => {
	it('breaks the shape: one line and one area per run', () => {
		const c = draw({ top: [10, 20, null, 30, 40], bottom: [1, 2, null, 3, 4] });
		expect(lines(c)).toHaveLength(2);
		expect(lines(c, true)).toHaveLength(2);
		expect(c.querySelectorAll('path.area')).toHaveLength(4);
	});

	it('closes each area under its own run, not under the gap', () => {
		const c = draw({ top: [10, 20, null, 30, 40] });
		const [first, second] = [...c.querySelectorAll('path.area')].map((area) => {
			const line = through(area);
			const feet = area.getAttribute('d')!.match(/L[^LZ]+/g)!.map((step) => Number(step.slice(1).trim().split(/[\s,]+/)[0]));
			expect(feet).toEqual([line.at(-1)![0], line[0][0]]);
			return feet;
		});
		expect(first[0]).toBeLessThan(second[1]);
	});

	it('is counted in words', () => {
		const c = draw({ top: [10, null, 30, null], format });
		expect(root(c).dataset.missing).toBe('2');
		expect(caption(c)).toBe('2 of 4 not measured');
	});

	it('leaves no dot when it is the newest', () => {
		expect(draw({ top: [10, 20, null] }).querySelector('.dot')).toBeNull();
		expect(draw({}).querySelector('.dot')).not.toBeNull();
	});

	it('still shows a reading that stands alone between two of them', () => {
		const c = draw({ top: [10, null, 20, null, 30, 40] });
		const alone = through(lines(c)[1]);
		expect(alone[1][0] - alone[0][0]).toBe(3);
	});

	it('says so when there is nothing at all', () => {
		const c = draw({ top: [] });
		expect(caption(c)).toBe('nothing measured');
		expect(c.querySelector('path')).toBeNull();
	});
});

describe('in words', () => {
	it('hides the drawing and states the label', () => {
		const c = draw({ from: '1 min ago' });
		expect(c.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
		expect(c.querySelector('.sr-only')?.textContent).toBe('Processor');
		expect(draw({ top: [10, null] }).querySelector('.sr-only')?.textContent).toBe('Processor, 1 of 2 not measured');
	});
});

describe('the smooth line', () => {
	const points: [number, number][] = [[0, 50], [10, 50], [20, 2], [30, 48], [40, 47], [50, 0]];

	it('passes through every reading', () => {
		const ends = smoothLine(points).match(/C[^C]+/g)!.map((step) => step.slice(1).split(' ').map(Number).slice(-2));
		expect(ends).toEqual(points.slice(1));
	});

	it('never shows a peak that was not measured', () => {
		smoothLine(points)
			.match(/C[^C]+/g)!
			.forEach((step, i) => {
				const [, y1, , y2] = step.slice(1).split(' ').map(Number);
				const [low, high] = [points[i][1], points[i + 1][1]].sort((a, b) => a - b);
				for (const y of [y1, y2]) {
					expect(y).toBeGreaterThanOrEqual(low - 0.01);
					expect(y).toBeLessThanOrEqual(high + 0.01);
				}
			});
	});
});
