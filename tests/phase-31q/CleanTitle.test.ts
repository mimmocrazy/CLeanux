/**
 * Phase 31Q, item 1 — the sidebar header loses its logo mark.
 *
 * `NavRail.svelte` used to pair a small `tux-logo.png` mark with the "CLeanux" wordmark; that
 * read as cluttered once the two were compared side by side. The fix removes the image entirely
 * and lets the wordmark carry the brand alone, with more generous size and tracking than the
 * tight pairing the icon used to require.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const NAV_RAIL = readFileSync(join(SRC, 'lib/NavRail.svelte'), 'utf8');
const NAV_STYLE = NAV_RAIL.slice(NAV_RAIL.indexOf('<style>'));

describe('NavRail: the brand block has no picture file', () => {
	it('no longer imports the tux logo asset', () => {
		expect(NAV_RAIL).not.toMatch(/tux-logo/);
		expect(NAV_RAIL).not.toMatch(/tuxLogo/);
	});

	it('no longer renders an <img> inside .rail-brand', () => {
		const brand = NAV_RAIL.match(/<div class="rail-brand"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
		expect(brand).not.toMatch(/<img/);
		// The name is text, whatever stands beside it (the drawn logo, since Phase 64).
		expect(brand).toMatch(/<span class="brand-name">CLeanux<\/span>/);
	});

	it('.brand-mark CSS rule is gone', () => {
		expect(NAV_STYLE).not.toMatch(/\.brand-mark/);
	});

	it('.brand-name sets the wordmark from tokens, never a hardcoded white', () => {
		const rule = NAV_STYLE.match(/\.brand-name\s*\{([^}]*)\}/)?.[1] ?? '';
		// Phase 61B: size and tracking moved onto the type scale with the rest of the rail (see
		// tests/phase-31r/LargerWordmark.test.ts); the colour rule this phase set is unchanged —
		// a token, which inverts in the light scheme where a bare #FFFFFF would not.
		expect(rule).toMatch(/font-size:\s*var\(--text-[a-z0-9]+\)/);
		expect(rule).toMatch(/color:\s*var\(--color-ink\)/);
	});
});
