/**
 * Phase 39C — the NavRail collapses to an icon column on a narrow window.
 *
 * Phase 39A made Home's grids measure the box they actually live in, and 39B gave the
 * undecorated window its corners, its resize border and one shared perimeter. Neither did
 * anything about the 244px the rail takes off the left of every view before the content gets a
 * say — at the 800px floor that is nearly a third of the window spent on seven words. Below
 * `62rem` the rail now keeps the seven destinations and drops everything else: 14.5rem →
 * 3.75rem, ~184px handed back.
 *
 * Two properties are worth stating up front, because they are what makes this a small change
 * rather than a rewrite of the most-tested component in the app (37 test files reference it):
 *
 *  1. **The collapse is pure CSS.** No markup branches on the breakpoint, so the accordion, the
 *     chevrons, the tree and every existing test of them are untouched by construction. The
 *     assertions below are therefore mostly source-level: jsdom applies no media queries at all,
 *     so a rendered test cannot tell a collapsed rail from an expanded one — the same constraint
 *     `tests/phase-19a/tokens.test.ts` documents at length and every CSS test here works around.
 *  2. **The one JavaScript read of the threshold exists only for the tooltip.** An icon-only rail
 *     owes the user some way to learn what the seven glyphs mean, and CSS cannot hang a native
 *     `title` on an element conditionally. That leaves the same number written twice — in the
 *     `@media` rule and in `COLLAPSE_QUERY` — which is a drift risk, so this file reads both out
 *     of the component and requires them to agree.
 *
 * Phase 61B rewrote the rail (flat rows, no tree, live figures, a footer line) and rewrote the
 * value assertions here in place: 15rem → `--rail-width-collapsed` (3.5rem), the wordmark keeping
 * its two capitals rather than vanishing, the figures and footer joining what is dropped. The
 * tree-specific half of this file (chevrons, open branches, `aria-expanded`) went with the tree.
 * The two properties above, and the accessible-name rule below, hold exactly as written.
 *
 * `aria-label` is deliberately *not* conditional: it is what names the button once the label is
 * hidden, and a drift between those two thresholds must never be able to leave seven unnamed
 * buttons behind. The rendered assertions below pin that it is present in both states and that
 * it names each button exactly what its visible label already said, so no existing
 * `getByRole('button', { name })` lookup in the suite changes meaning.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import NavRail from '../../src/lib/NavRail.svelte';
import { SECTIONS, SETTINGS } from '../../src/lib/sections';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

const SOURCE = read('src/lib/NavRail.svelte');
/** Both scripts: since Phase 61B a module script (the `RailFigure` type) comes first. */
const SCRIPT = SOURCE.slice(0, SOURCE.indexOf('<nav'));
/** Comments mention selectors and breakpoints; a rule's preamble must not become its name. */
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * The declarations of the first rule whose selector list contains `selector`, brace-matched.
 * A regex stopping at the first `}` cannot read an `@media` block, whose body is nothing but
 * nested rules — the same reason `tests/phase-39b/RailAlignment.test.ts` grew this helper.
 */
function block(css: string, selector: string): string {
	const found = css.indexOf(selector);
	expect(found, `selector ${selector} not found`).toBeGreaterThan(-1);
	const open = css.indexOf('{', found);

	let depth = 0;
	for (let i = open; i < css.length; i += 1) {
		if (css[i] === '{') depth += 1;
		else if (css[i] === '}') {
			depth -= 1;
			if (depth === 0) return css.slice(open + 1, i);
		}
	}

	throw new Error(`unbalanced braces after ${selector}`);
}

const COLLAPSED = block(STYLE, '@media (max-width: 62rem)');

/**
 * jsdom implements no `matchMedia`; `tests/setup.ts` supplies one that reports "no match" for
 * every query, which is the expanded state. This replaces it for the narrow half of the
 * breakpoint. Listener registration has to be real — Svelte's `MediaQuery` subscribes on read
 * and unsubscribes on teardown — even though nothing here ever dispatches a change.
 */
function stubViewportMatches(matches: boolean): void {
	vi.stubGlobal('matchMedia', (query: string) => {
		const listeners = new Set<EventListenerOrEventListenerObject>();
		return {
			matches,
			media: query,
			onchange: null,
			addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) =>
				void listeners.add(listener),
			removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) =>
				void listeners.delete(listener),
			addListener: () => {},
			removeListener: () => {},
			dispatchEvent: () => false
		};
	});
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('the breakpoint', () => {
	it('collapses below 62rem of viewport width', () => {
		expect(STYLE).toMatch(/@media \(max-width: 62rem\)\s*\{/);
	});

	it('measures the viewport, not a container — unlike Phase 39A on Home', () => {
		// The distinction is the whole reason 39A and 39C use different tools. The rail is a
		// direct child of `.app-shell`, which spans the window, so the viewport *is* the box this
		// rule needs; Home's grids sit inside a card the viewport says nothing about. A
		// `@container` here would need a container declared on an ancestor that has none.
		expect(STYLE).not.toMatch(/@container/);
		expect(STYLE).not.toMatch(/container-type/);
	});

	it('writes the same threshold in JavaScript, for the tooltip and nothing else', () => {
		const query = /const COLLAPSE_QUERY = '([^']+)'/.exec(SCRIPT)?.[1];
		const media = /@media \(([^)]+)\)\s*\{[\s\S]*?\.rail\s*\{\s*width:\s*var\(--rail-width-collapsed\)/.exec(STYLE)?.[1];

		expect(query).toBe('max-width: 62rem');
		expect(media).toBe(query);
	});

	it('reads it through Svelte’s own MediaQuery rather than a hand-rolled listener', () => {
		expect(SCRIPT).toMatch(/import \{ MediaQuery \} from 'svelte\/reactivity'/);
		expect(SCRIPT).toMatch(/new MediaQuery\(COLLAPSE_QUERY\)/);
	});
});

describe('what the collapsed rail keeps', () => {
	it('is the collapsed width token — a 15rem column would not be a collapse', () => {
		expect(block(COLLAPSED, '.rail')).toMatch(/width:\s*var\(--rail-width-collapsed\)\s*;/);
	});

	it('centres the icon in the row it is left alone in', () => {
		const item = block(COLLAPSED, '.rail-item');
		expect(item).toMatch(/justify-content:\s*center\s*;/);
		// One grid column, the glyph's own, and no horizontal padding: the row keeps the height it
		// has when expanded (rows are one fixed height, `--row`), so the column does not reflow into
		// a different rhythm as the window crosses the threshold — and the marker's arithmetic
		// offset stays true in both states.
		expect(item).toMatch(/grid-template-columns:\s*var\(--icon-md\)\s*;/);
		expect(item).toMatch(/padding:\s*0\s*;/);
		expect(item).not.toMatch(/height/);
	});

	it('keeps the brand block as the window’s drag handle, with the logo in it', () => {
		// The rail owns the top-left corner (Phase 19B moved the wordmark out of the titlebar), so
		// this block is where dragging the window by its corner happens, and its height is what
		// keeps the first icon on the line the title sits on. Phase 64: the logo stays
		// and the name goes, so the corner is never an empty box.
		expect(block(COLLAPSED, '.rail-brand')).toMatch(/justify-content:\s*center\s*;/);
		expect(block(COLLAPSED, '.brand-name')).toMatch(/display:\s*none\s*;/);
		expect(SOURCE).toMatch(/<div class="rail-brand" data-tauri-drag-region>/);
	});
});

describe('what the collapsed rail drops', () => {
	// `display: none`, not `visibility: hidden` and not a zero width: text nobody can read has to
	// leave the accessibility tree as well as the screen, and only `display: none` does both.
	const hidden = block(COLLAPSED, '.label,');

	it('hides the labels and the live figures', () => {
		expect(COLLAPSED).toMatch(/\.label,\s*\.figure\s*\{/);
		expect(hidden).toMatch(/display:\s*none\s*;/);
	});

	it('does it with display: none, so they leave the accessibility tree too', () => {
		expect(hidden).not.toMatch(/visibility:\s*hidden/);
		expect(hidden).not.toMatch(/opacity:\s*0/);
		expect(hidden).not.toMatch(/width:\s*0/);
	});

	it('keeps a figure’s description reachable while its digits are hidden', () => {
		// The figure is the row's `aria-describedby`, read from a `hidden` span the collapse never
		// touches — so a screen reader still hears "27 updates available" on the icon-only row.
		stubViewportMatches(true);
		render(NavRail, {
			tab: 'home',
			onSelect: () => {},
			figures: { updates: { value: '27', label: '27 updates available' } }
		});
		expect(screen.getByRole('button', { name: 'Updates' })).toHaveAccessibleDescription(
			'27 updates available'
		);
	});
});

describe('the expanded rail is exactly what it was', () => {
	it('declares the rail width token outside the media query', () => {
		expect(block(STYLE, '.rail {')).toMatch(/width:\s*var\(--rail-width\)\s*;/);
	});

	it('still carries the window’s shared perimeter', () => {
		// Phase 39B's `--space-6` on three sides became Phase 39E's `--shell-gutter` on the top
		// alone; the left and the bottom are the shell's (Phase 61B: `.app-shell-clip`). What this
		// test guards is unchanged — the rail reads the shared token and never a literal of its own.
		expect(block(STYLE, '.rail {')).toMatch(/margin-top:\s*var\(--shell-gutter\)\s*;/);
	});

	it('changes no markup at all — the collapse branches in CSS only', () => {
		// The one JavaScript read is the tooltip; nothing else in the markup may depend on the
		// breakpoint, or every test that renders this component tests a state it did not ask for.
		const reads = SOURCE.match(/collapsed\.current/g) ?? [];
		expect(reads).toHaveLength(1);
		expect(SOURCE).toMatch(/title=\{collapsed\.current \? item\.label : undefined\}/);
	});
});

describe('the accessible name survives the label being hidden', () => {
	it('names every section button whether or not the viewport is narrow', () => {
		for (const collapsed of [false, true]) {
			stubViewportMatches(collapsed);
			const { container, unmount } = render(NavRail, {
				tab: 'home',
				onSelect: () => {}
			});

			const labels = [...container.querySelectorAll('.rail-item')].map((item) =>
				item.getAttribute('aria-label')
			);
			expect(labels).toEqual([...SECTIONS, SETTINGS].map((item) => item.label));

			unmount();
			vi.unstubAllGlobals();
		}
	});

	it('names them what the visible label already said, so no existing lookup changes meaning', () => {
		render(NavRail, { tab: 'ports', onSelect: () => {} });

		for (const item of SECTIONS) {
			expect(screen.getByRole('button', { name: item.label })).toBeInTheDocument();
		}
		expect(screen.getByRole('button', { name: 'Ports' })).toHaveAttribute('aria-current', 'page');
	});
});

describe('the tooltip appears exactly when the label disappears', () => {
	it('hangs a native title on each icon while collapsed', () => {
		stubViewportMatches(true);
		const { container } = render(NavRail, { tab: 'home', onSelect: () => {} });

		const titles = [...container.querySelectorAll('.rail-item')].map((item) =>
			item.getAttribute('title')
		);
		expect(titles).toEqual([...SECTIONS, SETTINGS].map((item) => item.label));
	});

	it('carries none while expanded — a tooltip repeating a visible label is noise', () => {
		stubViewportMatches(false);
		const { container } = render(NavRail, { tab: 'home', onSelect: () => {} });

		// Settings is a gear with no visible label since Phase 75B: its tooltip repeats nothing.
		for (const item of container.querySelectorAll('.rail-item:not(.settings)')) {
			expect(item).not.toHaveAttribute('title');
		}
	});
});

describe('every section is reachable from the collapsed rail', () => {
	it('navigates on click, and leaves the sub-view to PageHeader’s tabs', () => {
		// Since Phase 61B the rail never carried sub-views at all; the collapse changes nothing
		// about where a click goes.
		stubViewportMatches(true);
		const selected: string[] = [];
		render(NavRail, {
			tab: 'home',
			onSelect: (id: string) => selected.push(id)
		});

		screen.getByRole('button', { name: 'Cleaner' }).click();
		screen.getByRole('button', { name: 'Docker' }).click();

		expect(selected).toEqual(['cleaner', 'docker']);
	});
});
