/**
 * Phase 31D, item 3 — InnerTabs gains physical press feedback: `.segment:active` shrinks
 * slightly (`scale(0.92)`), matching the developer's own literal snippet.
 *
 * Phase 61B: the segments became underline tabs (`.tab`); the press is kept on them, and the
 * transition duration moved onto the motion token like every other since Phase 61A.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const SOURCE = readFileSync(join(SRC, 'lib/InnerTabs.svelte'), 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

function rule(selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return STYLE.match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

describe('InnerTabs (Phase 31D): tactile press feedback', () => {
	it('.tab:active shrinks to scale(0.92)', () => {
		const active = rule('.tab:active');
		expect(active).toMatch(/transform:\s*scale\(0\.92\)/);
	});

	it('.tab carries a fast transform transition alongside its existing colour one', () => {
		const tab = rule('.tab');
		expect(tab).toMatch(/transform var\(--motion-fast\)/);
		expect(tab).toMatch(/color var\(--motion-fast\) var\(--ease-standard\)/);
	});

	it('reduced motion neutralises the press transform too, not just the colour transition', () => {
		const reduced = STYLE.slice(STYLE.indexOf('prefers-reduced-motion'));
		expect(reduced).toMatch(/\.tab:active\s*\{\s*transform:\s*none;/);
	});
});
