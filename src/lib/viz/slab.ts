import { clamp, mix, smooth } from '../spring';

/**
 * Phase 64 — the geometry of the slab: one disk drawn as one bar, and a camera that can stand
 * back to show all of it or move in until a 1% slice fills the width. Pure, no DOM.
 */
export interface SlabPiece {
	id: string;
	/** Bytes as drawn right now, which is an animated value, not necessarily the measured one. */
	bytes: number;
	/** 0–1: how selected, how hovered. */
	lift?: number;
	hover?: number;
}

export interface SlabBand {
	id: string;
	pieces: SlabPiece[];
	/** 0–1: how hovered the band is as a whole. */
	hover?: number;
	/** The slice a person can act on: stands proud of the slab while it is thin. */
	proud?: boolean;
}

export interface Stage {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface SlabCell {
	id: string;
	band: string;
	x: number;
	y: number;
	w: number;
	h: number;
	/** Corner radii: left end, right end. */
	left: number;
	right: number;
}

export interface SlabLayout {
	bands: SlabCell[];
	pieces: SlabCell[];
	/** Everything after the last band: free space, then what the system reserves. */
	rest: SlabCell[];
}

export const END_RADIUS = 18;
const INNER_RADIUS = 5;
const BAND_GAP = 3;
const PIECE_GAP = 2.5;
/** How far the actionable slice stands out of the slab while it is a sliver. */
export const PROUD = 12;
export const LIFT = 12;
const NUDGE = 5;

/**
 * The window onto the disk at camera position `zoom` (0 whole disk, 1 filled by `target`).
 * The zoom is even in log space, so a slice of 1% opens at a steady pace rather than in a rush at
 * the end; the origin moves with it so that everything appears to grow away from the target.
 */
export function camera(total: number, target: { at: number; size: number }, zoom: number): { from: number; span: number } {
	const size = clamp(target.size, total * 0.0005, total);
	const span = Math.exp(mix(Math.log(total), Math.log(size), clamp(zoom)));
	const travelled = total - size > 0 ? (total - span) / (total - size) : 0;
	return { from: target.at * travelled, span };
}

/**
 * Where every band and piece sits on `stage`. `total` is the whole disk; bands are laid from the
 * left; `rest` names the parts after them, whose last one always runs to the end.
 */
export function layoutSlab(
	total: number,
	bands: readonly SlabBand[],
	rest: readonly { id: string; bytes: number }[],
	targetId: string,
	zoom: number,
	stage: Stage
): SlabLayout {
	const out: SlabLayout = { bands: [], pieces: [], rest: [] };
	if (total <= 0 || stage.w <= 0 || stage.h <= 0) return out;
	const sizes = bands.map((b) => b.pieces.reduce((s, p) => s + Math.max(0, p.bytes), 0));
	let cursor = 0;
	const starts = sizes.map((s) => {
		const at = cursor;
		cursor += s;
		return at;
	});
	const t = Math.max(
		0,
		bands.findIndex((b) => b.id === targetId)
	);
	const { from, span } = camera(total, { at: starts[t] ?? 0, size: sizes[t] ?? total }, zoom);
	const right = stage.x + stage.w;
	const px = (v: number) => stage.x + ((v - from) / span) * stage.w;

	const cell = (id: string, band: string, v0: number, v1: number, gap: number, grow: number, up: number): SlabCell | null => {
		const b = px(v1);
		const x0 = Math.max(stage.x, px(v0));
		const x1 = Math.min(right, b) - (b >= right - 0.5 ? 0 : gap);
		const w = x1 - x0;
		if (w < 0.08) return null;
		const round = (d: number) => Math.min(mix(END_RADIUS, INNER_RADIUS, clamp(d / 24)), w / 2);
		return {
			id,
			band,
			x: x0,
			y: stage.y - grow - up,
			w,
			h: stage.h + 2 * grow + up,
			left: round(x0 - stage.x),
			right: round(right - x1)
		};
	};

	bands.forEach((band, i) => {
		const drawn = (sizes[i] / span) * stage.w;
		const proud = band.proud ? PROUD * (1 - smooth(drawn, 24, 260)) : 0;
		const grow = proud + (band.hover ?? 0) * NUDGE * (1 - clamp(zoom));
		const whole = cell(band.id, band.id, starts[i], starts[i] + sizes[i], BAND_GAP, grow, 0);
		if (whole) out.bands.push(whole);
		let at = starts[i];
		band.pieces.forEach((piece, j) => {
			const size = Math.max(0, piece.bytes);
			const width = (size / span) * stage.w;
			const gap = j === band.pieces.length - 1 ? BAND_GAP : Math.min(PIECE_GAP, width * 0.03);
			const up = (piece.lift ?? 0) * LIFT * clamp(zoom) + (piece.hover ?? 0) * 4;
			const c = cell(piece.id, band.id, at, at + size, gap, grow, up);
			if (c) out.pieces.push(c);
			at += size;
		});
	});

	let at = cursor;
	rest.forEach((part, i) => {
		const end = i === rest.length - 1 ? total : Math.min(total, at + part.bytes);
		const c = cell(part.id, part.id, at, end, i === rest.length - 1 ? 0 : BAND_GAP, 0, 0);
		if (c) out.rest.push(c);
		at = end;
	});
	return out;
}
