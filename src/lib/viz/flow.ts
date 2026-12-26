/**
 * Phase 64 — which applications the stream on Applications names, how high each band is, and what
 * the scale beside them says. No drawing and no DOM here.
 *
 * Two rules hold everywhere. Every height is a reading that was taken: between two of them there
 * is a line that passes neither, and before the first one the picture is level. And the bands always add up to every
 * process on the machine: what is not named is in "Everything else", never left out.
 */
import type { ProcessListing } from '../types';

export type FlowMetric = 'cpu' | 'memory';

/** One application at one moment. `cpu` is null when it could not be measured yet. */
export interface AppReading {
	name: string;
	cpu: number | null;
	kilobytes: number;
	/** The user's own applications are named; the system's processes go to "Everything else". */
	system: boolean;
}

export interface Reading {
	at: number;
	/** False for a first reading: CPU is a difference between two. */
	hasCpu: boolean;
	apps: ReadonlyMap<string, AppReading>;
}

export const SPAN_MS = 120_000;
/** Applications with a band of their own. Past this the bands are too thin to tell apart. */
export const NAMED = 7;
export const REST = 'everything-else';

export function readingOf(listing: ProcessListing, at: number): Reading {
	const apps = new Map<string, AppReading>();
	for (const group of listing.groups) {
		apps.set(group.key, {
			name: group.name,
			cpu: group.cpu_percent,
			kilobytes: group.memory_kilobytes,
			system: group.is_system
		});
	}
	return { at, hasCpu: listing.groups.some((group) => group.cpu_percent !== null), apps };
}

/** Readings kept past the two minutes: the picture runs a little behind the last one. */
const BEFORE = 3;

/** Two minutes of readings, plus a few before them, so the line always reaches the left edge. */
export function keep(readings: readonly Reading[]): Reading[] {
	const last = readings.at(-1);
	if (!last) return [];
	const first = readings.findIndex((r) => r.at >= last.at - SPAN_MS);
	return readings.slice(Math.max(0, first - BEFORE));
}

export function valueOf(app: AppReading | undefined, metric: FlowMetric): number {
	return (metric === 'cpu' ? app?.cpu : app?.kilobytes) ?? 0;
}

export function totalOf(reading: Reading, metric: FlowMetric): number {
	let sum = 0;
	for (const app of reading.apps.values()) sum += valueOf(app, metric);
	return sum;
}

/**
 * The applications with a band of their own, in the order they are stacked.
 *
 * One list for both measures, so changing between CPU and memory reshapes the same bands rather
 * than swapping them. An application already named keeps its band, and its place, until another is
 * clearly bigger: a ranking that flickered would redraw two minutes of picture at every reading.
 */
export function namedApps(readings: readonly Reading[], isSystem: (key: string, app: AppReading) => boolean, before: readonly string[] = []): string[] {
	const last = readings.at(-1);
	if (!last) return [];
	const score = new Map<string, number>();
	for (const metric of ['cpu', 'memory'] as const) {
		const all = readings.reduce((sum, r) => sum + totalOf(r, metric), 0);
		if (all <= 0) continue;
		for (const r of readings) {
			for (const [key, app] of r.apps) score.set(key, (score.get(key) ?? 0) + valueOf(app, metric) / all);
		}
	}
	const ranked = [...score]
		.filter(([key, s]) => {
			const app = last.apps.get(key);
			// One that has just quit keeps its band while its last readings are on screen.
			const known = app ?? [...readings].reverse().find((r) => r.apps.has(key))?.apps.get(key);
			return s > 0 && known !== undefined && !isSystem(key, known);
		})
		.map(([key, s]) => ({ key, s: before.includes(key) ? s * 1.4 : s }))
		.sort((a, b) => b.s - a.s || a.key.localeCompare(b.key))
		.slice(0, NAMED)
		.map(({ key }) => key);
	return [...before.filter((key) => ranked.includes(key)), ...ranked.filter((key) => !before.includes(key))];
}

/** Readings with nothing missing between them. A gap longer than `gap` starts a new run. */
export function runsOf(readings: readonly Reading[], gap: number): Reading[][] {
	const runs: Reading[][] = [];
	for (const r of readings) {
		const run = runs.at(-1);
		if (run && r.at - run[run.length - 1].at <= gap) run.push(r);
		else runs.push([r]);
	}
	return runs;
}

const PERCENT_STEPS = [2, 4, 10, 20, 40, 60, 100];
const GB = 1024 * 1024;

/** The top of the picture: the first round figure above everything in it. */
export function ceilingFor(peak: number, metric: FlowMetric): number {
	const above = peak * 1.08;
	if (metric === 'cpu') return PERCENT_STEPS.find((s) => s >= above) ?? 100;
	// 0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12… GB
	let top = GB / 4;
	while (top < above) top *= 2;
	const between = top * 0.75;
	return between >= above && top >= 2 * GB ? between : top;
}

/**
 * What the picture shows: the readings since the last break, so it is full from edge to edge from
 * the first one on. Time nobody measured is left out rather than drawn as an empty stretch.
 *
 * A first reading has no CPU figure, because CPU is the difference between two. Once there is one
 * that has it, the first is dropped, so both measures show the same moments.
 */
export function pictured(readings: readonly Reading[], gap: number, metric: FlowMetric): Reading[] {
	const run = runsOf(readings, gap).at(-1) ?? [];
	const measured = run.filter((r) => r.hasCpu);
	return measured.length > 0 || metric === 'cpu' ? measured : run;
}

/** Readings the width stands for at the start. Fewer, and the first ones would rush across. */
const FIRST_READINGS = 5;

/**
 * The stretch of time on screen when the right edge stands at `right`, in milliseconds.
 *
 * It starts at the first reading and grows with it up to two minutes; then it moves along. Being a
 * plain function of the right edge is what makes the motion one motion: the edge advances at a
 * steady pace and nothing else has to be decided.
 */
export function windowAt(right: number, first: number, every: number): [left: number, right: number] {
	const least = Math.min(SPAN_MS, every * FIRST_READINGS);
	return [Math.max(right - SPAN_MS, Math.min(first, right - least)), right];
}

/** How a picture drawn for one window is placed to show another: x becomes `scale * x + shift`. */
export function placed(drawn: readonly [number, number], shown: readonly [number, number], width: number): { scale: number; shift: number } {
	const span = shown[1] - shown[0];
	return { scale: (drawn[1] - drawn[0]) / span, shift: (width * (drawn[0] - shown[0])) / span };
}

/** Milliseconds between two steps of the stream: never more often than this, nor less. */
const [QUICKEST, SLOWEST] = [33, 100];

/**
 * How long the picture may stand still before anyone could tell: the time it takes to move by one
 * pixel. Phase 70. Every frame that shows something new has the whole window copied by the toolkit,
 * and a picture that creeps by a dozen pixels a second gains nothing from sixty of them.
 */
export function paceOf(pixels: number, duration: number): number {
	return Math.min(SLOWEST, Math.max(QUICKEST, duration / Math.max(1, Math.abs(pixels))));
}

/**
 * The slope of a smooth line at each of its points. Level at a peak, at a trough and at both ends,
 * and never steep enough to pass the readings it joins.
 */
export function slopesOf(xs: readonly number[], ys: readonly number[]): number[] {
	const steps = xs.slice(1).map((x, i) => (x > xs[i] ? (ys[i + 1] - ys[i]) / (x - xs[i]) : 0));
	return xs.map((_, i) => {
		const [a, b] = [steps[i - 1] ?? 0, steps[i] ?? 0];
		return a * b > 0 ? (2 * a * b) / (a + b) : 0;
	});
}

/** Height of that line between two points `run` apart, `t` of the way across. */
export function along(from: number, to: number, leaving: number, arriving: number, run: number, t: number): number {
	const [t2, t3] = [t * t, t * t * t];
	return from * (2 * t3 - 3 * t2 + 1) + leaving * run * (t3 - 2 * t2 + t) + to * (3 * t2 - 2 * t3) + arriving * run * (t3 - t2);
}

/** Seconds the opening takes, from the first band leaving the floor to the last one still. */
export const OPENING = 2.6;

/**
 * The opening: how much of its height a band has `t` seconds in, at `u` across the picture.
 *
 * The bands rise as a swell that enters on the left, one after another from the bottom, and a
 * ripple runs through them until they settle. At the end this is exactly 1, so what stays on
 * screen is what was measured.
 */
export function swell(t: number, u: number, band: number): number {
	if (t >= OPENING) return 1;
	const own = t - u * 0.55 - band * 0.07;
	if (own <= 0) return 0;
	const up = Math.min(1, own / 1.15);
	const risen = 1 - (1 - up) ** 3;
	const left = 1 - t / OPENING;
	const ripple = Math.sin(2 * Math.PI * (u * 1.35 - t * 0.75) + band * 0.55) * 0.42 * left * left;
	return Math.max(0, risen * (1 + ripple));
}

/** The reading closest to `at`: a figure is only ever quoted from a moment that was measured. */
export function nearest(readings: readonly Reading[], at: number): Reading | null {
	return readings.reduce<Reading | null>((best, r) => (best === null || Math.abs(r.at - at) < Math.abs(best.at - at) ? r : best), null);
}
