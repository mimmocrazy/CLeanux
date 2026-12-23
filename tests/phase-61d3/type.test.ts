/**
 * Phase 61D.3 — Inter at 15px, weight 450.
 *
 * The developer compared four real-app type setups and chose this one ("va bene inter"): the
 * text sizes move up a step, the tracking opens slightly to match, and the body weight sits
 * between Regular and Medium on Inter's variable axis. The display sizes and the mono stack are
 * untouched — the change is to reading text, not to headings or data.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NIGHT, ROOT } from '../phase-61a/tokenSheet';

const MAIN_TS = readFileSync(join(ROOT, 'src/main.ts'), 'utf8');

/** The `:root` value of a token, as written. */
function token(name: string): string {
	return NIGHT.get(`--${name}`) ?? '';
}

describe('text sizes', () => {
	it.each([
		['text-xs', '0.8125rem'],
		['text-sm', '0.875rem'],
		['text-base', '0.9375rem'],
		['text-lg', '1.09375rem']
	])('--%s is %s', (name, value) => {
		expect(token(name)).toBe(value);
	});

	it('puts body text at 15px', () => {
		expect(parseFloat(token('text-base')) * 16).toBe(15);
	});

	it('leaves the display sizes where they were', () => {
		expect(token('text-xl')).toBe('1.25rem');
		expect(token('text-2xl')).toBe('1.5rem');
	});
});

describe('tracking', () => {
	it.each([
		['tracking-xs', '0.012em'],
		['tracking-sm', '0.006em'],
		['tracking-base', '0em'],
		['tracking-lg', '-0.006em']
	])('--%s is %s', (name, value) => {
		expect(token(name)).toBe(value);
	});
});

describe('weight and family', () => {
	it('sets body copy at 450', () => {
		expect(token('font-weight-normal')).toBe('450');
	});

	it('keeps Inter as the first family for body and display, and the mono stack unchanged', () => {
		expect(token('font-body')).toMatch(/^'Inter Variable'/);
		expect(token('font-display')).toMatch(/^'Inter Variable'/);
		expect(token('font-data')).toMatch(/^'JetBrains Mono'/);
	});

	it('loads the variable Inter, so 450 is a real weight and not a rounding to 400 or 500', () => {
		expect(MAIN_TS).toMatch(/@fontsource-variable\/inter/);
	});
});
