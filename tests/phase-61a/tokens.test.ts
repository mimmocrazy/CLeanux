/**
 * Phase 61A — the token contract of the "Spec Sheet" sheet.
 *
 * Every palette token exists in both themes; the paper palette declared under the media query
 * and the one forced by `[data-scheme='paper']` are the same palette; every `var(--…)` anywhere
 * in `src/` names something that is defined (the class of bug that left `--color-warning`
 * undefined for twenty phases); and the scales hold the shape DESIGN.md promises.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_CSS, NIGHT, PAPER_FORCED, PAPER_MEDIA, ROOT, ruleBody, stripComments } from './tokenSheet';

function walk(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) walk(path, out);
		else if (/\.(svelte|css|ts)$/.test(path)) out.push(path);
	}
	return out;
}

function rem(value: string): number {
	const match = value.match(/^([\d.]+)rem$/);
	if (!match) throw new Error(`"${value}" is not a rem value`);
	return Number(match[1]);
}

describe('both themes carry the whole palette', () => {
	const palette = [...NIGHT].filter(([, value]) => /^#[0-9a-f]{6}$/i.test(value));

	it('finds a real palette to check', () => {
		expect(palette.length).toBeGreaterThan(30);
	});

	it.each(palette.map(([name]) => name))('%s is redefined for paper', (name) => {
		expect(PAPER_FORCED.has(name)).toBe(true);
	});

	it('paper declares nothing night does not', () => {
		const extra = [...PAPER_FORCED.keys()].filter((name) => !NIGHT.has(name));
		expect(extra).toEqual([]);
	});

	it('the media-query paper block and the forced paper block are identical', () => {
		expect([...PAPER_MEDIA]).toEqual([...PAPER_FORCED]);
	});

	it('every literal colour in the sheet is lower-case six-digit hex', () => {
		const tokens = [...NIGHT, ...PAPER_FORCED].filter(([, value]) => value.startsWith('#'));
		for (const [name, value] of tokens) expect(value, name).toMatch(/^#[0-9a-f]{6}$/);
	});
});

describe('every var() in src/ is defined somewhere', () => {
	const files = [...walk(join(ROOT, 'src')), join(ROOT, 'index.html')];
	const defined = new Set<string>();
	const used = new Map<string, string>();
	for (const file of files) {
		const source = stripComments(readFileSync(file, 'utf8'));
		for (const m of source.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
		for (const m of source.matchAll(/style:(--[\w-]+)/g)) defined.add(m[1]);
		for (const m of source.matchAll(/setProperty\(\s*['"](--[\w-]+)/g)) defined.add(m[1]);
		for (const m of source.matchAll(/var\(\s*(--[\w-]+)/g)) if (!used.has(m[1])) used.set(m[1], file);
	}

	it('finds the usual tokens in use', () => {
		expect(used.has('--color-ink')).toBe(true);
	});

	it('no undefined custom property is read', () => {
		// A name ending in a dash is built at run time (`var(--flow-${tone})`): it has to be the stem
		// of tokens that exist. `tests/phase-64/palette.test.ts` checks every tone it can take.
		const known = (name: string) =>
			name.endsWith('-') ? [...defined].some((token) => token.startsWith(name)) : defined.has(name);
		const missing = [...used].filter(([name]) => !known(name)).map(([name, file]) => `${name} (${file})`);
		expect(missing).toEqual([]);
	});
});

describe('scales', () => {
	it('the type scale never goes below 12px', () => {
		const sizes = [...NIGHT].filter(([name]) => /^--text-(xs|sm|base|lg|\d?xl)$/.test(name));
		expect(sizes.length).toBeGreaterThanOrEqual(8);
		for (const [name, value] of sizes) expect(rem(value) * 16, name).toBeGreaterThanOrEqual(12);
	});

	it('from base upward each step is a ~1.2 ratio (1.14–1.28)', () => {
		// Phase 61D.3 raised the text sizes (base 15px, lg 17.5px) and left the display sizes alone,
		// so lg → xl closed to 1.143. Still a visible step; the floor moved from 1.15 to 1.14 rather
		// than nudging an approved size by a fraction of a pixel.
		const steps = ['base', 'lg', 'xl', '2xl', '3xl', '4xl'].map((s) => rem(NIGHT.get(`--text-${s}`) ?? ''));
		for (let i = 1; i < steps.length; i += 1) {
			const ratio = steps[i] / steps[i - 1];
			expect(ratio).toBeGreaterThanOrEqual(1.14);
			expect(ratio).toBeLessThanOrEqual(1.28);
		}
	});

	it('rem is pinned to 16px, so the 4px grid is a real 4px grid', () => {
		expect(ruleBody(APP_CSS, ':root')).toMatch(/(^|;|\s)font-size:\s*16px;/);
	});

	it('the spacing scale sits on the 4px grid', () => {
		const spaces = [...NIGHT].filter(([name]) => /^--space-\d$/.test(name));
		expect(spaces.length).toBe(8);
		for (const [name, value] of spaces) expect((rem(value) * 16) % 4, name).toBe(0);
	});

	it('motion is 120 / 180 / 240ms', () => {
		expect(NIGHT.get('--motion-fast')).toBe('120ms');
		expect(NIGHT.get('--motion-base')).toBe('180ms');
		expect(NIGHT.get('--motion-slow')).toBe('240ms');
	});

	it('the layer scale is strictly increasing in the order things stack', () => {
		const order = ['raised', 'sticky', 'menu', 'drawer', 'dialog', 'toast', 'boot'].map((z) => Number(NIGHT.get(`--z-${z}`)));
		for (let i = 1; i < order.length; i += 1) expect(order[i]).toBeGreaterThan(order[i - 1]);
	});

	it('icon sizes and row heights are defined', () => {
		for (const name of ['--icon-sm', '--icon-md', '--icon-lg', '--row-height', '--row-height-compact', '--control-sm', '--control-md', '--control-lg']) {
			expect(NIGHT.has(name), name).toBe(true);
		}
		expect(rem(NIGHT.get('--row-height') ?? '') * 16).toBe(44);
		expect(rem(NIGHT.get('--row-height-compact') ?? '') * 16).toBe(36);
	});
});
