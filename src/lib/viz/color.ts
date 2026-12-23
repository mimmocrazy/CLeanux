/**
 * Phase 64 — colour arithmetic for what is drawn on a canvas. The colours themselves stay in
 * `app.css`; this reads them and mixes them, so a picture and the list beside it cannot disagree.
 */
export type Rgb = readonly [number, number, number];

/** `#rgb`, `#rrggbb`, `rgb(…)`. Anything else — a missing token, in a test — reads as grey. */
export function parseColor(text: string): Rgb {
	const value = text.trim();
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1];
	if (hex) {
		const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
		return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as unknown as Rgb;
	}
	const parts = /^rgba?\(([^)]+)\)$/i.exec(value)?.[1].split(/[\s,/]+/).map(Number);
	if (parts && parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) return [parts[0], parts[1], parts[2]];
	return [128, 128, 128];
}

/** `t` of the way from `a` to `b`. */
export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
	return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function css(color: Rgb, alpha = 1): string {
	const [r, g, b] = color.map(Math.round);
	return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

/** WCAG relative luminance, to pick the ink that reads on a colour. */
export function luminance(color: Rgb): number {
	const [r, g, b] = color.map((c) => {
		const s = c / 255;
		return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}
