/**
 * Phase 31P, item 1 — NavRail becomes a floating island again.
 *
 * `tests/phase-19b/NavRail.test.ts` and `tests/phase-31d/NavRail.test.ts` were rewritten in
 * place to assert the new `.rail` values directly (they are the pinned-regression tests this
 * change deliberately reverses). This file covers what neither of those pins: that the margin
 * gap is backed by the app shell's own canvas colour, so the rail actually reads as a distinct
 * object rather than a rule change with nothing to show for it, and that the new material is
 * exactly the app's existing shared `.surface` recipe rather than an invented one-off.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const NAV_RAIL = readFileSync(join(SRC, 'lib/NavRail.svelte'), 'utf8');
const NAV_STYLE = NAV_RAIL.slice(NAV_RAIL.indexOf('<style>'));
const APP_SOURCE = readFileSync(join(SRC, 'App.svelte'), 'utf8');
const APP_CSS = readFileSync(join(SRC, 'app.css'), 'utf8');

function rule(source: string, selectorPattern: string): string {
	return source.match(new RegExp(`${selectorPattern}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

describe('the rail margin has something to show against: the app shell stays on --color-canvas', () => {
	it('.app-shell is still the OLED-near-black canvas the margin gap reveals', () => {
		const shell = rule(APP_SOURCE, '\\.app-shell');
		expect(shell).toMatch(/background:\s*var\(--color-canvas\)/);
	});
});

// Phase 61E retired the shared `.surface` class (things that float wear `.overlay` now); the
// rail keeps the recipe it was given here, spelled out in its own rule.
describe('the rail keeps the island material 31P gave it, not an invented one', () => {
	it('surface-1, hairline border, radius-lg, and no .surface class left to drift from', () => {
		expect(APP_CSS).not.toMatch(/^\.surface\b/m);

		const rail = rule(NAV_STYLE, '\\.rail');
		expect(rail).toMatch(/background:\s*var\(--color-surface-1\)/);
		expect(rail).toMatch(/border:\s*1px solid var\(--color-hairline\)/);
		expect(rail).toMatch(/border-radius:\s*var\(--radius-lg\)/);
	});

	it('the island is still framed on three sides and flush on the right', () => {
		// 31P's literal was 0.6rem on three sides, then Phase 39B's `--space-6`, and now Phase
		// 39E's `--shell-gutter` — three answers to one question, and the shape 31P asked for
		// survives all three: inset on top, left and bottom, flush on the right where the gap to
		// the content is the content column's own padding.
		//
		// What changed in 39E is who declares which side. The rail keeps only its top, because
		// `.rail-brand` is a `data-tauri-drag-region` and shell padding would carve a dead band
		// above it; the left and bottom moved to `.app-shell`, which is also what clips the scroll
		// viewport — so the content column finally gets the same frame instead of running under
		// the window's rounded corner. `tests/phase-39e/ShellPerimeter.test.ts` owns the detail;
		// what this test still guards is 31P's own claim, that the rail is an island rather than
		// a docked panel.
		// Comments stripped: the rule's own comment explains why `margin-right` is absent, and a
		// negative assertion that reads the prose it is documented by proves nothing.
		//
		// Phase 61B: the left and bottom moved one box in, to `.app-shell-clip`, so the clip no
		// longer cuts the rail's raised shadow; the rail declares its top alone, `margin-top`.
		const rail = rule(NAV_STYLE, '\\.rail').replace(/\/\*[\s\S]*?\*\//g, '');
		expect(rail).toMatch(/margin-top:\s*var\(--shell-gutter\)/);
		expect(rail).not.toMatch(/margin(-right|-left|-bottom)?:\s*(?!var\(--shell-gutter\);)/);

		expect(rule(APP_SOURCE, '\\.app-shell-clip')).toMatch(
			/padding:\s*0 var\(--shell-gutter\) var\(--shell-gutter\)/
		);
	});

	it('the doc comment above .rail documents the Phase 31P reversal', () => {
		// Phase 61B: the component's doc comment sits in its instance script, after a module
		// script that exports `RailFigure` — so everything above the markup, not the first script.
		const comment = NAV_RAIL.slice(0, NAV_RAIL.indexOf('<nav'));
		expect(comment).toMatch(/Phase 31P/);
	});
});
