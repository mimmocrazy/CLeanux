/**
 * Phase 39E — one perimeter for the whole window.
 *
 * The window's inner frame used to be declared five separate times, always as `--space-6`, and
 * only ever for the rail: `NavRail`'s margin, `Titlebar`'s height and padding, `main`'s padding,
 * `PageHeader`'s padding, `.tabs-row`'s bleed. Five copies of one intent, and the copy that was
 * missing is the one this phase exists for — nothing gave the *scroll viewport* a bottom or a
 * right edge, because `main`'s padding is part of the scrolled content rather than of the box that
 * clips it.
 *
 * Three of the developer's four reports on 2026-08-28 were that omission seen from three sides:
 *
 *   1. cards sliced on a diagonal by `--window-radius` at the bottom corners — the boot loader's
 *      corner looked right because a flat canvas fill is all that ever reaches it;
 *   2. the right column's edges not agreeing with the rail's (24px against a visible border on the
 *      left, 24+6 against nothing on the right, 24 against 0 at the bottom);
 *   3. a dead dark band on the right of a horizontally overflowing process table, with the action
 *      buttons cut in half against the window edge and no margin beyond the cut.
 *
 * So the assertions below are mostly about *where a number is allowed to live*, not about its
 * value. A perimeter declared by the box that clips is a perimeter the scroll viewport inherits;
 * the same number declared inside the scrolled content is not, and that difference is the entire
 * defect. The value assertions (12px, and 8px below the rail's own collapse threshold) exist so
 * the two halves of a threshold cannot drift apart, the way `tests/phase-39c` pins its pair.
 *
 * Phase 61B kept every rule here and moved two owners, rewritten in place: the perimeter padding
 * went one box in, from `.app-shell` to `.app-shell-clip` (the clipping box — so the floating
 * rail's raised shadow is drawn inside the clip rather than cut by it), and the page gained its
 * own inner gutter (`--page-gutter`) inside that frame. The scroll viewport still stops a gutter
 * short of every edge; only the margin a page keeps *within* the viewport is new.
 *
 * CSS is read from source. jsdom resolves no cascade, no custom properties and no media queries,
 * so a rendered test could not tell any of this apart — the constraint documented at length in
 * `tests/phase-19a/tokens.test.ts` and the idiom every layout test since Phase 21A has used.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const styleOf = (component: string) =>
	component.slice(component.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');

const APP_CSS = read('src/app.css');
const APP_SOURCE = read('src/App.svelte');
const APP = styleOf(APP_SOURCE);
const RAIL_SOURCE = read('src/lib/NavRail.svelte');
const RAIL = styleOf(RAIL_SOURCE);
const TITLEBAR = styleOf(read('src/lib/Titlebar.svelte'));
const PAGE_HEADER = styleOf(read('src/lib/PageHeader.svelte'));

/** Brace-matched, so a rule containing a nested block is still read whole. */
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

/** `app.css` has no `<style>` wrapper, so strip its comments directly. */
const APP_CSS_RULES = APP_CSS.replace(/\/\*[\s\S]*?\*\//g, '');

describe('the perimeter is one token', () => {
	it('declares --shell-gutter at 12px, smaller than the 24px it replaces', () => {
		// The developer's words were that the gap between the window edge and the rail should be
		// smaller. It also now costs the content twice — once on each side — where the old 24px
		// was charged only on the left.
		expect(APP_CSS_RULES).toMatch(/--shell-gutter:\s*12px\s*;/);
	});

	it('steps down to 8px at exactly the width the rail collapses on', () => {
		// Not a new threshold: 62rem is Phase 39C's, and the two are the same decision from
		// opposite ends — a 24px frame around a 60px icon column is a frame wider than a third of
		// what it frames. Read out of both files rather than restated, so they cannot drift.
		const step = block(APP_CSS_RULES, '@media (max-width: 62rem)');
		expect(step).toMatch(/--shell-gutter:\s*8px\s*;/);

		const railQuery = /const COLLAPSE_QUERY = '([^']+)'/.exec(RAIL_SOURCE)?.[1];
		expect(railQuery).toBe('max-width: 62rem');
	});

	it('survives being maximised, unlike the two tokens beside it', () => {
		// `--window-inset` and `--window-radius` collapse to zero there, and should: a maximised
		// window has no transparent margin left to draw a shadow into. Its content still wants to
		// be off the screen edge, so this one does not follow them.
		const maximised = block(APP_CSS_RULES, ":root[data-window-maximized='true']");
		expect(maximised).toMatch(/--window-inset:\s*0px\s*;/);
		expect(maximised).toMatch(/--window-radius:\s*0px\s*;/);
		expect(maximised).not.toMatch(/--shell-gutter/);
	});
});

describe('the box that clips is the box that declares the perimeter', () => {
	it('puts left, right and bottom on the clipping box itself', () => {
		// This is the fix for reports 1 and 3 in one line. Phase 61B: `.app-shell-clip` is what
		// carries the `clip-path` that actually clips (WebKit ignores `.app-shell`'s
		// `overflow: hidden` against its radius — Phase 40 round 4), so padding here moves the
		// scroll viewport's own edges inward. Nothing but canvas can then reach a rounded corner,
		// and a table too wide for the window is cut on a deliberate line with a margin beyond it.
		expect(block(APP, '.app-shell-clip {')).toMatch(
			/padding:\s*0\s+var\(--shell-gutter\)\s+var\(--shell-gutter\)\s*;/
		);
		expect(block(APP, '.app-shell-clip {')).toMatch(/clip-path:\s*inset\(0 round var\(--window-radius\)\)/);
		expect(block(APP, '.app-shell {')).not.toMatch(/padding/);
	});

	it('leaves the top to the two columns, because the drag region lives inside them', () => {
		// Padding on the shell is outside every child. `data-tauri-drag-region` is on `.titlebar`
		// and on `.rail-brand`, so a top padding here would carve a band across the top of the
		// window where dragging does nothing. Both columns read the same token instead, and the
		// titlebar overlay reaches back up past the column's margin to the window's edge.
		expect(block(RAIL, '.rail {')).toMatch(/margin-top:\s*var\(--shell-gutter\)\s*;/);
		expect(block(APP, '.content-column {')).toMatch(/margin-top:\s*var\(--shell-gutter\)\s*;/);
		expect(block(TITLEBAR, '.titlebar {')).toMatch(/top:\s*calc\(-1 \* var\(--shell-gutter\)\)\s*;/);
		expect(block(TITLEBAR, '.titlebar {')).toMatch(
			/padding:\s*0\s+calc\(var\(--shell-gutter\) \/ 2\)\s*;/
		);
		expect(read('src/lib/Titlebar.svelte')).toMatch(/data-tauri-drag-region/);
		expect(RAIL_SOURCE).toMatch(/data-tauri-drag-region/);
	});

	it('makes the gap between the columns the content column’s, not the header’s', () => {
		// Declared once on the column, every row inside it — titlebar, header, scroll viewport —
		// starts on the same line as a consequence rather than by three separate agreements.
		expect(block(APP, '.content-column {')).toMatch(/padding-left:\s*var\(--shell-gutter\)\s*;/);
		expect(block(RAIL, '.rail {')).not.toMatch(/margin-right/);
	});
});

describe('the window controls and Home’s scrollbar share a corner', () => {
	it('starts the scrollbar below the controls, so it never runs into the close button', () => {
		// Only Home scrolls from the column's top: every other page has its header above.
		expect(block(APP, '.content.headless::-webkit-scrollbar-track {')).toMatch(
			/margin-top:\s*var\(--control-sm\)\s*;/
		);
	});
});

describe('inside the frame, the page keeps one gutter of its own', () => {
	it('declares --page-gutter, and steps it down with the perimeter at the collapse width', () => {
		expect(APP_CSS_RULES).toMatch(/--page-gutter:\s*2\.25rem\s*;/);
		expect(block(APP_CSS_RULES, '@media (max-width: 62rem)')).toMatch(
			/--page-gutter:\s*var\(--space-5\)\s*;/
		);
	});

	it('gives `main` the page gutter on both sides, and the perimeter only at the end of the scroll', () => {
		// The perimeter (the frame the viewport stops at) must not move back inside the scrolled
		// content — that was the whole defect. The page gutter is a different thing: the margin a
		// page keeps within the viewport, which is exactly where it belongs. The bottom keeps the
		// perimeter as clearance for the last card, at the end of the scroll.
		const rule = block(APP, 'main {');
		expect(rule).toMatch(/padding:\s*var\(--scroll-inset-top\)\s+var\(--page-gutter\)\s+var\(--shell-gutter\)\s*;/);
		// Phase 64: nothing for a sticky head to cancel. WebKitGTK and Chromium disagree about padding.
		expect(rule).toMatch(/--scroll-inset-top:\s*0px/);
		expect(APP).toMatch(/main::before\s*\{[^}]*height:\s*var\(--space-4\)/);
		expect(rule).not.toMatch(/--space-6/);
	});

	it('gives the page header the same gutter, plus the scrollbar compensation Phase 31G gave it', () => {
		// `.content` always shows its track, and this header is its non-scrolling sibling — so the
		// header owes that width on the right or every card's edge sits left of the title's.
		expect(block(PAGE_HEADER, '.page-header {')).toMatch(
			/padding:\s*var\(--page-header-top\)\s+calc\(var\(--page-gutter\)\s*\+\s*var\(--scrollbar-width\)\)\s+0\s+var\(--page-gutter\)\s*;/
		);
		// Phase 61B: `scroll`, not `auto` + `scrollbar-gutter: stable` — WebKitGTK does not reserve
		// the gutter for a styled scrollbar on a page that fits.
		expect(block(APP, '.content {')).toMatch(/overflow-y:\s*scroll\s*;/);
	});

	it('draws no tinted hairline head under the header any more', () => {
		// Phase 61B: the section mark is the bare glyph beside the title; a run of accent under the
		// header would be a second mark for one fact.
		expect(PAGE_HEADER).not.toMatch(/\.page-header::after/);
	});

	it('leaves the sub-tab strip on the page gutter, with no bleed past the header’s padding', () => {
		// Phase 39D bled the strip past the header's padding so a scrolled strip ran to the edge.
		// The underline tabs sit on the page gutter like everything else now and scroll inside
		// their own list (`tests/phase-39d/InnerTabsOverflow.test.ts`), so the header's row carries
		// neither a bleed nor an overflow.
		const tabsRow = block(PAGE_HEADER, '.tabs-row {');
		expect(tabsRow).not.toMatch(/margin|padding|overflow/);
	});
});

describe('the width this gives back at the 800px floor', () => {
	it('is what stops the process table needing a horizontal scroll there', () => {
		// The arithmetic behind report 3, with the rail collapsed and the gutter at 8px:
		//
		//   800  window
		//   -20  `--window-inset`, 10px either side
		//    -8  the shell's left padding
		//   -56  the collapsed rail (`--rail-width-collapsed`, 3.5rem since Phase 61B)
		//    -8  the content column's left padding
		//    -8  the shell's right padding
		//   ≈700 usable width, against ≈618 before this phase
		//
		// Phase 61B then spends 2 × `--page-gutter` (20px each at this width) inside the scroll
		// viewport, leaving ≈660 for the table itself.
		//
		// `ProcessList`'s summed column floor is well under that, so the table fits and the dead
		// band the developer photographed does not occur at the floor at all. This asserts the
		// floor is still declared — the number the arithmetic is anchored to.
		//
		// Phase 74 lowered the floor to 640, where the table folds its lesser columns instead;
		// `make narrow` measures it there.
		const config = JSON.parse(read('src-tauri/tauri.conf.json'));
		expect(config.app.windows[0].minWidth).toBe(640);
		expect(config.app.windows[0].minHeight).toBe(560);
		expect(block(RAIL, '@media (max-width: 62rem)')).toMatch(/width:\s*var\(--rail-width-collapsed\)\s*;/);
		expect(APP_CSS_RULES).toMatch(/--rail-width-collapsed:\s*3\.5rem\s*;/);
	});
});
