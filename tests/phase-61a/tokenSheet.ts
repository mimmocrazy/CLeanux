/**
 * Phase 61A — reads `src/app.css` as a token sheet.
 *
 * jsdom resolves no cascade and evaluates no media query, so every Phase 61A test reads the
 * stylesheet as text, the same way the earlier token tests do. This module is the one place
 * that knows how the sheet is laid out: a night `:root`, the paper palette twice (under the
 * system-preference media query and under `[data-scheme='paper']`), and the per-section tabs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const ROOT = process.cwd();
export const APP_CSS_RAW = readFileSync(join(ROOT, 'src/app.css'), 'utf8');
export const APP_CSS = stripComments(APP_CSS_RAW);

export function stripComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** The body of the first rule whose prelude matches `prelude` exactly (after trimming). */
export function ruleBody(css: string, prelude: string, from = 0): string {
	let index = from;
	while (index < css.length) {
		const open = css.indexOf('{', index);
		if (open === -1) break;
		const start = Math.max(css.lastIndexOf('}', open), css.lastIndexOf(';', open), css.lastIndexOf('{', open - 1)) + 1;
		const head = css.slice(start, open).trim();
		const close = matchingBrace(css, open);
		if (head === prelude) return css.slice(open + 1, close);
		index = open + 1;
	}
	throw new Error(`app.css has no rule "${prelude}"`);
}

function matchingBrace(css: string, open: number): number {
	let depth = 0;
	for (let i = open; i < css.length; i += 1) {
		if (css[i] === '{') depth += 1;
		else if (css[i] === '}') {
			depth -= 1;
			if (depth === 0) return i;
		}
	}
	throw new Error(`unbalanced braces at offset ${open}`);
}

/** Custom-property declarations at the top level of a rule body, in source order. */
export function customProperties(body: string): Map<string, string> {
	const map = new Map<string, string>();
	for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
		map.set(match[1], match[2].replace(/\s+/g, ' ').trim());
	}
	return map;
}

export const NIGHT = customProperties(ruleBody(APP_CSS, ':root'));
const mediaBody = ruleBody(APP_CSS, '@media (prefers-color-scheme: light)');
export const PAPER_MEDIA = customProperties(ruleBody(mediaBody, ":root:not([data-scheme='night'])"));
export const PAPER_FORCED = customProperties(ruleBody(APP_CSS, ":root[data-scheme='paper']"));

export type Theme = 'night' | 'paper';

export function themeTokens(theme: Theme): Map<string, string> {
	if (theme === 'night') return NIGHT;
	return new Map([...NIGHT, ...PAPER_FORCED]);
}

/** Resolves a token to a #rrggbb hex in the given theme, following var() references. */
export function resolveHex(name: string, theme: Theme, seen: string[] = []): string {
	const tokens = themeTokens(theme);
	const value = tokens.get(name);
	if (value === undefined) throw new Error(`${name} is not defined in the ${theme} theme`);
	if (seen.includes(name)) throw new Error(`circular reference: ${[...seen, name].join(' -> ')}`);
	const ref = value.match(/^var\(\s*(--[\w-]+)\s*\)$/);
	if (ref) return resolveHex(ref[1], theme, [...seen, name]);
	const hex = value.match(/^#([0-9a-f]{6})$/i);
	if (!hex) throw new Error(`${name} = "${value}" in ${theme} is not a plain hex or var()`);
	return `#${hex[1].toLowerCase()}`;
}

export function luminance(hex: string): number {
	const channel = (offset: number) => {
		const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
		return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}
