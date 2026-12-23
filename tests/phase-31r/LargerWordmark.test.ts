/**
 * Phase 31R, item 2 — the sidebar's "CLeanux" wordmark carries presence: the rail's only piece
 * of branding, bigger and bolder than the rows below it.
 *
 * Phase 61B rewrote the values, not the intent. 31R's `1.25rem`/`700`/`0.02em` were literals;
 * the Spec Sheet foundation puts every size on the type scale (Phase 61A literal ratchet), and
 * the wordmark is now the display face, wide (`font-stretch` above 100%) and tight — the
 * engineered nameplate of a datasheet rather than a spaced-out label.
 *
 * Phase 61D rewrote the width assertion on purpose: Inter, the face that replaces Archivo, has no
 * width axis. The nameplate quality now comes from bold weight set tight — negative tracking from
 * the size-paired scale — rather than from a wide cut.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const NAV_RAIL = readFileSync(join(SRC, 'lib/NavRail.svelte'), 'utf8');
const NAV_STYLE = NAV_RAIL.slice(NAV_RAIL.indexOf('<style>'));
const brand = NAV_STYLE.match(/\.brand-name\s*\{([^}]*)\}/)?.[1] ?? '';
const label = NAV_STYLE.match(/\n\t\.rail-item\s*\{([^}]*)\}/)?.[1] ?? '';

describe('NavRail: the wordmark carries more presence', () => {
	it('is set in the display face at bold weight', () => {
		expect(brand).toMatch(/font-family:\s*var\(--font-display\)/);
		expect(brand).toMatch(/font-weight:\s*var\(--font-weight-bold\)/);
	});

	it('is a step above the row labels on the type scale', () => {
		const scale = ['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl'];
		const step = (rule: string) => scale.indexOf(rule.match(/font-size:\s*var\(--text-([a-z0-9]+)\)/)?.[1] ?? '');
		expect(step(label)).toBeGreaterThanOrEqual(0);
		expect(step(brand)).toBeGreaterThan(step(label));
	});

	it('is set tight, which is what makes it a nameplate rather than a spaced-out label', () => {
		expect(brand).toMatch(/letter-spacing:\s*var\(--tracking-(lg|xl|2xl|3xl)\)/);
		expect(brand).not.toMatch(/font-stretch/);
	});

	it('keeps a token colour, never a literal white', () => {
		expect(brand).toMatch(/color:\s*var\(--color-ink\)/);
	});
});
