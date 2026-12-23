/**
 * Phase 31J — the Smart Action Hub's two three-way bars stop borrowing `--metric-*` hues and
 * get six literal steps of their own (`app.css`'s `--hub-updates-1/-2/-3` and
 * `--hub-cleanup-1/-2/-3`). The bug this fixes: the borrowed version put `--metric-network`'s
 * blue behind `flatpak`, and that blue is close enough to white at low saturation that a
 * flatpak-only bar (the common single-manager case) rendered as a washed-out near-white bar
 * filling the whole width. The ramps and their pastel guard went with their last reader (61A).
 *
 * jsdom resolves no cascade, so — per the established pattern in `tests/phase-31i/
 * NavRailHoverFix.test.ts` and `tests/phase-19a/tokens.test.ts` — these assertions read
 * `app.css` and `HomeView.svelte`'s `<style>` block as text.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const cssSource = readFileSync(resolve(__dirname, '../../src/app.css'), 'utf-8');
const componentSource = readFileSync(resolve(__dirname, '../../src/lib/HomeView.svelte'), 'utf-8');
const styleBlock = componentSource.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';

/** Reads a `--token: #hex;` declaration's value out of `app.css`'s `:root` block. */
function token(name: string): string {
	const pattern = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`);
	return cssSource.match(pattern)?.[1]?.toLowerCase() ?? '';
}

// Retired in Phase 61A: the six `--hub-updates-*`/`--hub-cleanup-*` tokens lost their last reader
// in Phase 31R (see the note that used to sit here: the Command Strip dropped the per-source bar
// breakdown), and the Spec Sheet token sheet does not carry tokens nothing reads. The pastel
// guard they existed for has no subject left. Phase 64 retires `--metric-ram-cache` the same way:
// the page cache is a part of Memory, drawn in Memory's own quieter tint (decision 5 reversed),
// and the token had no reader either.

describe('RAM page cache is drawn as a part of Memory', () => {
	it('has no hue of its own, and takes the tint of the instrument it sits in', () => {
		expect(token('metric-ram-cache')).toBe('');
		expect(componentSource).not.toContain('--metric-ram-cache');
		expect(styleBlock).toMatch(/\.s2\s*\{[^}]*color-mix\(in srgb, var\(--metric\) 45%/);
	});

	it('the pillar accent and the metric-card colour are set independently, not as one combined rule', () => {
		// Before Phase 31J this was one rule:
		// `.metric-card[data-metric='memory'], .hub-card[data-metric='memory'] { ... }`
		// — a single selector list means both must always resolve to the same value, which is
		// exactly what decision 5 undoes. Phase 38 makes that structurally impossible for the
		// pillar (an inline style, not a CSS selector match, can never be folded into a combined
		// list with `.metric-card`'s rule) — this pins that no such combined selector reappears.
		expect(styleBlock).not.toMatch(
			/\.metric-card\[data-metric='memory'\],\s*\.console-pillar\[data-metric='memory'\]/
		);
	});
});
