/**
 * Phase 64 — the treemap behind the Disk mosaic. Pure geometry, no DOM.
 *
 * `squarify` lays tiles out as close to square as the numbers allow. `rowsOf` remembers the rows
 * it chose and `flow` lays the *same* rows out again with other sizes: when something is deleted
 * its neighbours grow into the room it leaves, instead of the whole field reshuffling.
 */
export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** One strip of tiles. `down`: they are stacked top to bottom, and the strip takes width. */
export interface TileRow {
	down: boolean;
	ids: number[];
}

/** The rows of a squarified treemap of `sizes` in a `w` by `h` box, by index into `sizes`. */
export function rowsOf(sizes: readonly number[], w: number, h: number): TileRow[] {
	const total = sizes.reduce((sum, v) => sum + Math.max(0, v), 0);
	if (total <= 0 || w <= 0 || h <= 0) return [];
	const scale = (w * h) / total;
	const queue = sizes
		.map((v, i) => ({ i, area: v * scale }))
		.filter((t) => t.area > 0)
		.sort((a, b) => b.area - a.area);
	const rows: TileRow[] = [];
	let at = 0;
	while (at < queue.length) {
		const down = w >= h;
		const side = Math.min(w, h);
		const ids: number[] = [];
		let sum = 0;
		let worst = Infinity;
		const largest = queue[at].area;
		while (at < queue.length) {
			const { i, area } = queue[at];
			const next = sum + area;
			// The queue is sorted, so a strip's worst tile is always its first or its last.
			const ratio = Math.max((side * side * largest) / (next * next), (next * next) / (side * side * area));
			if (ids.length > 0 && ratio > worst) break;
			worst = ratio;
			sum = next;
			ids.push(i);
			at++;
		}
		const thickness = side > 0 ? sum / side : 0;
		if (down) w = Math.max(0, w - thickness);
		else h = Math.max(0, h - thickness);
		rows.push({ down, ids });
	}
	return rows;
}

/** Lays remembered rows out in `box` with the sizes as they are now. Sizes may be zero. */
export function flow(rows: readonly TileRow[], sizes: readonly number[], box: Rect): Rect[] {
	const out: Rect[] = sizes.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }));
	let { x, y, w, h } = box;
	let rest = rows.reduce((sum, row) => sum + row.ids.reduce((s, i) => s + (sizes[i] ?? 0), 0), 0);
	for (const { down, ids } of rows) {
		const sum = ids.reduce((s, i) => s + (sizes[i] ?? 0), 0);
		const part = rest > 0 ? Math.min(1, sum / rest) : 0;
		let at = 0;
		for (const i of ids) {
			const f = sum > 0 ? sizes[i] / sum : 0;
			out[i] = down
				? { x, y: y + at * h, w: w * part, h: h * f }
				: { x: x + at * w, y, w: w * f, h: h * part };
			at += f;
		}
		if (down) {
			x += w * part;
			w -= w * part;
		} else {
			y += h * part;
			h -= h * part;
		}
		rest -= sum;
	}
	return out;
}

/** The tile under a point, or -1. Later tiles are drawn on top, so they win. */
export function tileAt(rects: readonly (Rect | null)[], px: number, py: number): number {
	for (let i = rects.length - 1; i >= 0; i--) {
		const r = rects[i];
		if (r && px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h) return i;
	}
	return -1;
}
