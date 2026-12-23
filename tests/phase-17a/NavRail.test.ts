/**
 * Phase 17A — NavRail restyle: guards against the exact regression the user reported
 * after Phase 16C (the rail kept its pre-Dark-Matte violet background and a neon
 * text-shadow glow on the active item). Reads NavRail.svelte's source live so any
 * future edit reintroducing either one fails `make test` immediately.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(__dirname, '../../src/lib/NavRail.svelte'), 'utf-8');
const styleBlock = source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';

describe('NavRail restyle (Phase 17A)', () => {
	/**
	 * Until Phase 19B this asserted `class="rail surface"`. The rail stopped being a card
	 * then — it ran the full window height, flush to the left edge, with one hairline on the
	 * only side it met anything. What this test is actually for is the regression it was
	 * written for: the rail must take its material from the palette, not invent one. That is
	 * asserted directly now instead of by proxy through the shared class.
	 *
	 * Phase 31D moved the rail one more step, from `--color-surface-1` to `--color-canvas`
	 * itself, so the rail blended with the app shell's own OLED-near-black background instead
	 * of reading as a panel sitting on top of it. Phase 31P reverses that: the rail is a
	 * floating island again, so it needs to read as its own object once more — back to
	 * `--color-surface-1` with a full hairline border on all four sides. Still a scale token,
	 * not an invented colour — the regression this test guards against — so the assertion is
	 * updated, not dropped.
	 */
	it('takes its material from the surface scale instead of a local one', () => {
		const railRule = styleBlock.match(/\.rail\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(railRule).toMatch(/background:\s*var\(--color-surface-1\)/);
		expect(railRule).toMatch(/border:\s*1px solid var\(--color-hairline\)/);
	});

	it('no longer declares the old violet glass background', () => {
		expect(styleBlock).not.toMatch(/rgba\(26, 26, 58/);
	});

	it('no longer applies a neon text-shadow glow to the active item', () => {
		expect(styleBlock).not.toMatch(/text-shadow/);
	});

	// Phase 61B: the row no longer paints a fill at all — a translucent marker glides behind it.
	// Still never a translucent *white* wash, the regression this test exists for. Phase 64: colour
	// belongs to data now, so the marker is ink mixed toward transparent and follows the theme.
	it('marks the active row with an ink marker, not a translucent white wash', () => {
		const marker = styleBlock.match(/\n\t\.marker\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(marker).toMatch(/color-mix\(in srgb, var\(--color-ink\) \d+%, transparent\)/);
		expect(styleBlock).not.toMatch(/rgba\(255, 255, 255/);
	});
});
