/**
 * Phase 64 — the colour an application keeps in the stream and in its row.
 *
 * It is the nearest of a fixed set to the colour of the application's own icon, so Firefox is the
 * orange one without anybody saying so. The set is fixed because icons are not: half a desktop is
 * blue, and two blue bands on top of each other are one band. Each tone is used once at a time.
 */
import type { Rgb } from './color';

/** Tone name (`--flow-…` in `app.css`) and the hue it stands for, in degrees. */
export const APP_TONES = {
	orange: 24,
	yellow: 50,
	green: 157,
	cyan: 189,
	blue: 217,
	violet: 258,
	pink: 340
} as const;
export type AppTone = keyof typeof APP_TONES;
const NAMES = Object.keys(APP_TONES) as AppTone[];

/** The hue most of the coloured pixels share, or null when the picture has no colour to speak of. */
export function dominantHue(pixels: ArrayLike<number>): number | null {
	const bins = new Float32Array(24);
	let seen = 0;
	for (let i = 0; i + 3 < pixels.length; i += 4) {
		const alpha = pixels[i + 3] / 255;
		seen += alpha;
		const [hue, chroma] = hueOf([pixels[i], pixels[i + 1], pixels[i + 2]]);
		if (chroma > 0.15) bins[Math.floor(hue / 15) % 24] += chroma * alpha;
	}
	// A gradient spread over neighbouring bins still counts as one colour: its middle.
	const near = (i: number, by: number) => bins[(i + by) % 24] + bins[(i - by + 24) % 24];
	const around = [...bins].map((v, i) => v + near(i, 1) * 0.75 + near(i, 2) * 0.5);
	const top = Math.max(...around);
	return seen === 0 || top < seen * 0.06 ? null : around.indexOf(top) * 15 + 7.5;
}

function hueOf([r, g, b]: Rgb): [hue: number, chroma: number] {
	const hi = Math.max(r, g, b);
	const c = hi - Math.min(r, g, b);
	if (c === 0) return [0, 0];
	const h = hi === r ? ((g - b) / c + 6) % 6 : hi === g ? (b - r) / c + 2 : (r - g) / c + 4;
	return [h * 60, c / 255];
}

export const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/** Same application, same preference: used when the icon is missing or has no colour. */
export function hashed(key: string): number {
	let hash = 0;
	for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
	return hash % 360;
}

/**
 * Gives every key a tone. A key that has one keeps it, so a band never changes colour while it is
 * on screen. Of the others, the closest match goes first: the violet icon gets the violet before
 * a blue one takes it for want of a better.
 */
export function assignTones(keys: readonly string[], hues: ReadonlyMap<string, number | null>, before: ReadonlyMap<string, AppTone> = new Map()): Map<string, AppTone> {
	const given = new Map<string, AppTone>();
	for (const key of keys) {
		const had = before.get(key);
		if (had) given.set(key, had);
	}
	const free = new Set(NAMES.filter((tone) => ![...given.values()].includes(tone)));
	const waiting = new Set(keys.filter((key) => !given.has(key)));
	while (waiting.size > 0) {
		let best: { key: string; tone: AppTone; far: number } | null = null;
		for (const key of waiting) {
			const hue = hues.get(key);
			for (const tone of free.size > 0 ? free : NAMES) {
				// An invented preference never beats a real one.
				const far = apart(APP_TONES[tone], hue ?? hashed(key)) + (hue == null ? 360 : 0);
				if (!best || far < best.far) best = { key, tone, far };
			}
		}
		free.delete(best!.tone);
		waiting.delete(best!.key);
		given.set(best!.key, best!.tone);
	}
	return given;
}

const asked = new Map<string, Promise<number | null>>();

/** The hue of an icon, read once per picture from a copy 24 pixels wide. */
export function iconHue(src: string): Promise<number | null> {
	let answer = asked.get(src);
	if (!answer) {
		answer = read(src).catch(() => null);
		asked.set(src, answer);
	}
	return answer;
}

async function read(src: string): Promise<number | null> {
	const image = new Image();
	const loaded = new Promise((done, failed) => {
		image.onload = done;
		image.onerror = failed;
	});
	image.src = src;
	await loaded;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 24;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) return null;
	ctx.drawImage(image, 0, 0, 24, 24);
	return dominantHue(ctx.getImageData(0, 0, 24, 24).data);
}
