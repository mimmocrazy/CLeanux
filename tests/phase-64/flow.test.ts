/**
 * Phase 64 — the arithmetic of the stream on Applications.
 *
 * Two promises: every height is a reading that was taken, and the bands add up to the machine.
 */
import { describe, expect, it } from 'vitest';
import type { ProcessListing } from '../../src/lib/types';
import {
	NAMED,
	OPENING,
	SPAN_MS,
	along,
	ceilingFor,
	keep,
	namedApps,
	nearest,
	pictured,
	placed,
	readingOf,
	runsOf,
	slopesOf,
	swell,
	totalOf,
	valueOf,
	windowAt,
	type AppReading,
	type Reading
} from '../../src/lib/viz/flow';

const GB = 1024 * 1024;
const app = (cpu: number | null, kilobytes = 1000, system = false): AppReading => ({ name: 'x', cpu, kilobytes, system });
const reading = (at: number, apps: Record<string, AppReading> = {}): Reading => ({ at, hasCpu: true, apps: new Map(Object.entries(apps)) });
const system = (_: string, a: AppReading) => a.system;

describe('a reading', () => {
	const listing = (cpu: number | null) =>
		({ groups: [{ key: 'a', name: 'Alpha', cpu_percent: cpu, memory_kilobytes: 42, is_system: false }] }) as unknown as ProcessListing;

	it('says when the processor was not measured, instead of calling it zero', () => {
		expect(readingOf(listing(null), 5).hasCpu).toBe(false);
		expect(readingOf(listing(0), 5).hasCpu).toBe(true);
		expect(readingOf(listing(null), 5).apps.get('a')?.cpu).toBeNull();
	});

	it('adds up everything on the machine', () => {
		const r = reading(0, { a: app(10, 100), b: app(5, 200, true), c: app(null, 1) });
		expect(totalOf(r, 'cpu')).toBe(15);
		expect(totalOf(r, 'memory')).toBe(301);
		expect(valueOf(undefined, 'cpu')).toBe(0);
	});
});

describe('the window', () => {
	it('keeps two minutes and a few readings before them', () => {
		const all = Array.from({ length: 100 }, (_, i) => reading(i * 2000));
		const kept = keep(all);
		const last = all[99].at;
		expect(kept.at(-1)?.at).toBe(last);
		expect(kept[0].at).toBeLessThan(last - SPAN_MS);
		expect(kept[3].at).toBeGreaterThanOrEqual(last - SPAN_MS);
		expect(keep([])).toEqual([]);
	});

	it('is as wide as the time measured, and stops growing at two minutes', () => {
		expect(windowAt(30_000, 0, 2000)).toEqual([0, 30_000]);
		expect(windowAt(500_000, 0, 2000)).toEqual([500_000 - SPAN_MS, 500_000]);
	});

	it('gives a single reading a width too, so the picture is never empty', () => {
		expect(windowAt(0, 0, 2000)[0]).toBeLessThan(0);
	});

	it('moves without a jump: a small step of the right edge is a small step of the left one', () => {
		let before = windowAt(0, 0, 2000);
		for (let right = 50; right < 200_000; right += 50) {
			const now = windowAt(right, 0, 2000);
			expect(now[0] - before[0]).toBeGreaterThanOrEqual(0);
			expect(now[0] - before[0]).toBeLessThanOrEqual(50);
			before = now;
		}
	});

	it('places a picture drawn for one window so that every moment lands where another shows it', () => {
		const [drawn, shown] = [[0, 40_000], [-2000, 36_000]] as const;
		const x = (at: number, [l, r]: readonly [number, number]) => ((at - l) / (r - l)) * 900;
		const { scale, shift } = placed(drawn, shown, 900);
		for (const at of [0, 7000, 36_000]) expect(scale * x(at, drawn) + shift).toBeCloseTo(x(at, shown));
	});

	it('shows the readings since the last break, so no stretch of it is blank', () => {
		const all = [reading(0), reading(2000), reading(60_000), reading(62_000)];
		expect(pictured(all, 6000, 'memory').map((r) => r.at)).toEqual([60_000, 62_000]);
		expect(pictured([], 6000, 'cpu')).toEqual([]);
	});

	it('waits for a CPU figure, and shows memory meanwhile', () => {
		const first = { ...reading(0), hasCpu: false };
		expect(pictured([first], 6000, 'cpu')).toEqual([]);
		expect(pictured([first], 6000, 'memory')).toEqual([first]);
		expect(pictured([first, reading(900)], 6000, 'memory').map((r) => r.at)).toEqual([900]);
	});

	it('starts a new run after a break, so nothing is drawn across it', () => {
		const runs = runsOf([reading(0), reading(2000), reading(30_000), reading(32_000)], 6000);
		expect(runs.map((run) => run.map((r) => r.at))).toEqual([[0, 2000], [30_000, 32_000]]);
	});

	it('quotes the nearest reading, never one in between', () => {
		const all = [reading(0), reading(2000), reading(4000)];
		expect(nearest(all, 2900)?.at).toBe(2000);
		expect(nearest(all, 99_999)?.at).toBe(4000);
		expect(nearest([], 1)).toBeNull();
	});
});

describe('the opening', () => {
	const across = [0, 0.25, 0.5, 0.75, 1];

	it('starts from the floor and ends exactly on what was measured', () => {
		for (const u of across) for (let band = 0; band <= NAMED; band++) {
			expect(swell(0, u, band)).toBe(0);
			expect(swell(OPENING, u, band)).toBe(1);
			expect(swell(OPENING - 0.01, u, band)).toBeCloseTo(1, 2);
		}
	});

	it('comes in from the left, and never goes below the floor', () => {
		expect(swell(0.4, 0, 0)).toBeGreaterThan(swell(0.4, 0.5, 0));
		expect(swell(0.4, 1, 0)).toBe(0);
		for (let t = 0; t < OPENING; t += 0.05) for (const u of across) expect(swell(t, u, 3)).toBeGreaterThanOrEqual(0);
	});
});

describe('the line between readings', () => {
	const xs = [0, 10, 20, 30, 40, 50];
	const ys = [4, 10, 11, 3, 3, 9];

	it('goes through every reading and passes none', () => {
		const m = slopesOf(xs, ys);
		for (let i = 0; i < xs.length - 1; i++) {
			const at = (t: number) => along(ys[i], ys[i + 1], m[i], m[i + 1], 10, t);
			expect(at(0)).toBeCloseTo(ys[i]);
			expect(at(1)).toBeCloseTo(ys[i + 1]);
			for (let t = 0; t <= 1; t += 0.05) {
				expect(at(t)).toBeGreaterThanOrEqual(Math.min(ys[i], ys[i + 1]) - 1e-6);
				expect(at(t)).toBeLessThanOrEqual(Math.max(ys[i], ys[i + 1]) + 1e-6);
			}
		}
	});

	it('keeps climbing through a reading, and is level at a peak and at both ends', () => {
		const m = slopesOf(xs, ys);
		expect(m[1]).toBeGreaterThan(0);
		expect([m[0], m[2], m[3], m[5]]).toEqual([0, 0, 0, 0]);
	});
});

describe('which applications get a name', () => {
	it('names the biggest, and never a system process', () => {
		const r = reading(0, { big: app(50), small: app(5), kernel: app(90, 9000, true) });
		expect(namedApps([r], system)).toEqual(['big', 'small']);
	});

	it('stops at the number of colours there are', () => {
		const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`a${i}`, app(i + 1)]));
		expect(namedApps([reading(0, many)], system)).toHaveLength(NAMED);
	});

	it('keeps a band in its place while the ranking only flickers', () => {
		const r = reading(0, { a: app(10), b: app(11) });
		expect(namedApps([r], system, ['a', 'b'])).toEqual(['a', 'b']);
	});

	it('gives the place up to one that is clearly bigger', () => {
		const apps = Object.fromEntries(Array.from({ length: NAMED }, (_, i) => [`old${i}`, app(1)]));
		const r = reading(0, { ...apps, fresh: app(60) });
		const names = namedApps([r], system, Object.keys(apps));
		expect(names).toContain('fresh');
		expect(names).toHaveLength(NAMED);
	});

	it('keeps one that has just quit while its readings are still on screen', () => {
		expect(namedApps([reading(0, { gone: app(30) }), reading(2000, { b: app(1) })], system)).toContain('gone');
	});
});

describe('the scale', () => {
	it.each([[0.5, 2], [1.9, 4], [9, 10], [55, 60], [99, 100], [100, 100]])('a peak of %s%% CPU is read against %s%%', (peak, top) => {
		expect(ceilingFor(peak, 'cpu')).toBe(top);
	});

	it.each([[0.1, 0.25], [1.2, 1.5], [2.5, 3], [5, 6], [7, 8]])('a peak of %s GB is read against %s GB', (peak, top) => {
		expect(ceilingFor(peak * GB, 'memory')).toBe(top * GB);
	});
});
