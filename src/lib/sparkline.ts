/**
 * The history behind a sparkline, and the geometry that draws it.
 *
 * Kept out of the component on purpose: what a sparkline is allowed to *claim* is the whole
 * point of it, and that is a rule worth testing without mounting anything.
 *
 * The rule is one line long: **a sample that was never measured is a gap, never a zero.** A
 * stats stream drops frames — a container restarts, the daemon stalls its counters, the first
 * sample has no baseline to compute a rate from. Drawing those as points on the floor produces a
 * chart that says "this container went idle", which is a statement nobody made. So the history
 * carries `null`, the path is broken into segments at every `null`, and the run of missing time
 * shows as an interruption in the line.
 */

/** How many samples a sparkline remembers. At one sample a second this is a little over a minute. */
export const SPARK_HISTORY = 40;

/** One point of history: a value, or the absence of one. */
export type SparkPoint = number | null;

/**
 * Appends a sample, dropping the oldest once the window is full.
 *
 * Returns a new array rather than mutating, so a Svelte 5 rune sees the assignment.
 */
export function pushSample(
	history: readonly SparkPoint[],
	value: SparkPoint,
	limit: number = SPARK_HISTORY,
): SparkPoint[] {
	if (limit <= 0) {
		return [];
	}
	const next = [...history, value];
	return next.length > limit ? next.slice(next.length - limit) : next;
}

/**
 * The scale a chart is drawn against.
 *
 * `ceiling` is what the top of the box means. It is never zero: a flat line of zeroes is a real
 * reading and has to be drawn along the bottom, not divided by nothing.
 */
export interface SparkScale {
	ceiling: number;
	/** Whether the ceiling is the fixed one or was taken from the data. */
	fromData: boolean;
}

/**
 * Picks the ceiling for a series.
 *
 * With a `fixed` ceiling (a percentage, where 100 means something) the axis stays put, so two
 * containers side by side are comparable and a quiet one looks quiet. Without one (bytes, where
 * no absolute maximum exists) it scales to the tallest sample — which makes the shape readable
 * and the *height* meaningless, so a component using this must label the peak.
 */
export function scaleFor(values: readonly SparkPoint[], fixed?: number): SparkScale {
	if (fixed !== undefined && fixed > 0) {
		return { ceiling: fixed, fromData: false };
	}
	let peak = 0;
	for (const value of values) {
		if (value !== null && Number.isFinite(value) && value > peak) {
			peak = value;
		}
	}
	// Everything zero, or nothing measured at all: any positive ceiling draws the same flat
	// line, and 1 avoids a division by zero without inventing a peak.
	return { ceiling: peak > 0 ? peak : 1, fromData: true };
}

/**
 * Turns a history into SVG polyline point strings — **one per unbroken run of measurements**.
 *
 * A series with a hole in the middle yields two strings, and the component draws two polylines
 * with nothing between them. Joining across the hole would draw a straight line through time
 * that was never observed, which reads as "it was interpolating between these two values" rather
 * than "it was not looking".
 *
 * A run of exactly one measurement still produces a segment: `<polyline>` with a single point
 * draws nothing, so the component renders those as dots. Returning them keeps that decision in
 * the component where the shape is chosen, rather than silently discarding a real reading here.
 */
export function segments(
	values: readonly SparkPoint[],
	width: number,
	height: number,
	scale: SparkScale,
): string[] {
	if (values.length === 0 || width <= 0 || height <= 0) {
		return [];
	}

	// With a single slot the point sits at the left edge; with more, they span the full width.
	const step = values.length > 1 ? width / (values.length - 1) : 0;
	const runs: string[] = [];
	let current: string[] = [];

	values.forEach((value, index) => {
		if (value === null || !Number.isFinite(value)) {
			if (current.length > 0) {
				runs.push(current.join(' '));
				current = [];
			}
			return;
		}
		const x = index * step;
		// Clamped, because a sample above a fixed ceiling (CPU past 100% on a multi-core box)
		// must not be drawn outside the box where it would overlap the row above.
		const ratio = Math.min(Math.max(value / scale.ceiling, 0), 1);
		const y = height - ratio * height;
		current.push(`${round(x)},${round(y)}`);
	});

	if (current.length > 0) {
		runs.push(current.join(' '));
	}
	return runs;
}

/** How many of the samples in a window carry no measurement. Shown, never hidden. */
export function missingCount(values: readonly SparkPoint[]): number {
	return values.filter((value) => value === null || !Number.isFinite(value)).length;
}

function round(value: number): number {
	return Math.round(value * 100) / 100;
}

/**
 * One smooth line through a run of points, left to right, as SVG path commands (no `M`).
 *
 * Monotone cubic (Fritsch and Carlson): it passes through every reading and never rises above or
 * falls below the two it joins, so the curve cannot show a peak that was not measured.
 */
export function smoothLine(points: readonly (readonly [number, number])[]): string {
	const n = points.length;
	if (n < 2) return '';
	const slope = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
	const tangent = points.map((_, i) => {
		if (i === 0) return slope[0];
		if (i === n - 1) return slope[n - 2];
		const [a, b] = [slope[i - 1], slope[i]];
		// A turning point is flat, and nowhere is steeper than three times its gentler side.
		return a * b <= 0 ? 0 : Math.sign(a) * Math.min(Math.abs(a + b) / 2, 3 * Math.abs(a), 3 * Math.abs(b));
	});
	return slope
		.map((_, i) => {
			const [x0, y0] = points[i];
			const [x1, y1] = points[i + 1];
			const third = (x1 - x0) / 3;
			return `C${round(x0 + third)} ${round(y0 + tangent[i] * third)} ${round(x1 - third)} ${round(y1 - tangent[i + 1] * third)} ${x1} ${y1}`;
		})
		.join('');
}
