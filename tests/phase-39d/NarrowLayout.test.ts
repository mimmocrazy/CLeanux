/**
 * Phase 39D, second half — the narrow-window sweep, recorded as assertions.
 *
 * The Phase 39 plan asked for a pass over the other six views at the 800px floor and said, in
 * as many words, *report findings before changing them*. The sweep found exactly one thing
 * genuinely broken — the sub-tab strip, which `InnerTabsOverflow.test.ts` covers — and a set of
 * places that already survive a narrow window *by a specific mechanism* rather than by luck.
 *
 * That second set is the point of this file. Each mechanism below is one line of CSS that
 * nothing else in the app depends on, invisible until it is deleted, and only observable at a
 * width no test renders at. Written down here, they stop being coincidences: a future phase that
 * removes one gets a red test naming the view it just broke, instead of a defect nobody sees
 * until the window is dragged small.
 *
 * The arithmetic the sweep worked against — the content column at the 800px floor, with the
 * Phase 39C rail collapsed:
 *
 *   800  window
 *   -20  `--window-inset` either side (Phase 39B)
 *   -60  the collapsed rail (3.75rem)
 *   -24  the rail's `--space-6` margin
 *   -48  `main`'s padding either side
 *   -6   the reserved scrollbar gutter
 *   ≈642 usable card width
 *
 * Phase 39E redistributed those middle terms — one `--shell-gutter` (8px below 62rem) declared by
 * `.app-shell` on the left, right and bottom, plus one on the content column, replacing the rail's
 * 24px margin and `main`'s 24px either side. The sum moved to ≈690 (≈696 before the scrollbar
 * gutter), which is *more* room than the sweep assumed. Nothing below is invalidated by that: each
 * assertion pins a mechanism that has to hold at whatever the floor width turns out to be, and a
 * wider floor only makes them harder to observe by hand — which is exactly why they are written
 * down here rather than re-measured each time.
 *
 * Deliberately **not** changed, and asserted here so it stays deliberate: `ProcessList`,
 * `SocketList` and `DiskTree` keep their documented decision to hand horizontal overflow to the
 * app's own scroll container rather than squeeze columns below their floor. Squeezing them is
 * not a fix — a process table whose name column is 40px wide has stopped being a table.
 *
 * Phase 61C changed ProcessList's half of that decision. The Running table is a real `<table>`
 * with fixed numeric columns and a flexible name column, and on a narrow container it sheds
 * columns instead — the meters and origin first, then Disk I/O — so the name keeps its room and
 * nothing scrolls sideways. That is still not squeezing: no column is shrunk below what its
 * content needs; columns that would not fit are dropped whole.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const styleOf = (component: string) =>
	component.slice(component.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');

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

describe('the page header gives way before the title does', () => {
	it('wraps the actions onto their own line rather than squeezing the heading', () => {
		// `.actions` is `flex-shrink: 0` — a search field and two buttons have a floor below which
		// they stop being usable. The wrap on the row above is what makes that safe: the actions
		// drop under the title instead of pushing it out of the header.
		const titleRow = block(styleOf(read('src/lib/PageHeader.svelte')), '.title-row {');
		expect(titleRow).toMatch(/flex-wrap:\s*wrap\s*;/);
		expect(block(styleOf(read('src/lib/PageHeader.svelte')), '.actions {')).toMatch(
			/flex-shrink:\s*0\s*;/
		);
	});
});

describe('the two non-wrapping toolbars shrink on their text side instead', () => {
	it('Docker’s socket path breaks instead of pushing its button off the page', () => {
		// Phase 64: the daemon's line is a fact under the list now, beside its one action.
		const facts = styleOf(read('src/lib/MachineFacts.svelte'));
		expect(block(facts, 'code {')).toMatch(/overflow-wrap:\s*anywhere\s*;/);
	});

	it('Disk’s folder picker can shrink because its group opts out of the auto minimum', () => {
		// Same shape, different mechanism: `.picker` (61D; `.root` before) wraps a label and a
		// `Select`, and `min-width: 0` stops the Select's intrinsic width from acting as a floor.
		expect(block(styleOf(read('src/lib/DiskView.svelte')), '.picker {')).toMatch(
			/min-width:\s*0\s*;/
		);
	});
});

// Phase 61C moved the Large Files threshold out of the list's own toolbar into the page header's
// filter row, and replaced the chip row with a single select — so the give now lives in two
// places: the filter row wraps, and the Cleaner's rows drop the size bar before the figure.
describe('the Cleaner gives way before it breaks', () => {
	it('the header filter row wraps rather than overflowing', () => {
		expect(block(styleOf(read('src/lib/FilterBar.svelte')), '.filter-bar {')).toMatch(
			/flex-wrap:\s*wrap\s*;/
		);
	});

	it('a narrow Cleaner puts the path under the name instead of cutting both short', () => {
		// Phase 64: the size bar is gone (the slab above says it), so what gives way is the line.
		const narrow = block(styleOf(read('src/lib/CleanupView.svelte')), '@container cleaner (max-width: 44rem)');
		expect(narrow).toMatch(/\.row-text\s*{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);/);
		expect(narrow).toMatch(/li\s*{\s*min-height:\s*3\.5rem;/);
		expect(styleOf(read('src/lib/CleanupView.svelte'))).not.toMatch(/\.size-bar/);
	});

});

describe('nothing that floats over the app is wider than the app', () => {
	it('a confirm dialog is a percentage with a cap, inside a padded scrim', () => {
		const style = styleOf(read('src/lib/ConfirmDialogShell.svelte'));
		// Phase 61E: the cap is one of two width tokens, so the floor has to come from the panel
		// being `width: 100%` and the backdrop reserving a margin around it.
		expect(block(style, '.dialog {')).toMatch(/width:\s*100%\s*;/);
		expect(block(style, '.dialog {')).toMatch(/max-width:\s*var\(--dialog-narrow\)\s*;/);
		expect(block(style, '.dialog.wide {')).toMatch(/max-width:\s*var\(--dialog-wide\)\s*;/);
		expect(block(style, '.backdrop {')).toMatch(/padding:\s*1\.5rem\s*;/);
	});

	it('the welcome modal caps at the narrow dialog width and takes the width below that', () => {
		const style = styleOf(read('src/lib/WelcomeModal.svelte'));
		expect(block(style, '.modal {')).toMatch(/width:\s*100%\s*;/);
		expect(block(style, '.modal {')).toMatch(/max-width:\s*var\(--dialog-narrow\)\s*;/);
	});

	it('the Docker log drawer is min(64rem, 100%), not a fixed 64rem', () => {
		// The drawer is `position: fixed` and full-bleed; a flat 64rem would run off both sides of
		// an 800px window. Phase 39A's container-query hazard was about this same component.
		expect(block(styleOf(read('src/lib/LogDrawer.svelte')), '.drawer {')).toMatch(
			/width:\s*min\(64rem, 100%\)\s*;/
		);
	});
});

describe('the three tables keep a documented narrow-window decision', () => {
	it('ProcessList sheds whole columns on a narrow container instead of scrolling', () => {
		const style = styleOf(read('src/lib/ProcessList.svelte'));
		// Phase 67: a 1280-pixel screen leaves the table 60rem, and "CLeanux" read "CLea…" there.
		expect(block(style, '@container running (max-width: 68rem)')).toMatch(/\.origin\s*\{\s*display:\s*none/);
		expect(block(style, '@container running (max-width: 52rem)')).toMatch(/\.meter\s*\{\s*display:\s*none/);
		// Phase 74: Disk I/O and Processes go under the name, folded and not removed (tests/phase-74).
		expect(block(style, '@container running (max-width: 44rem)')).toMatch(/\.io,[^{]*\{\s*width:\s*1px/);
		expect(block(style, '.list')).toMatch(/table-layout:\s*fixed/);
	});

	it('DiskTree still declares its own column floors', () => {
		expect(styleOf(read('src/lib/DiskTree.svelte'))).toMatch(
			/grid-template-columns:\s*1\.5rem minmax\(8rem, 1fr\) minmax\(7rem, 0\.7fr\) 5\.5rem/
		);
	});
});

describe('Phase 39A’s container queries are still what makes Home fit', () => {
	it('the Home instruments still step on the container, not the window', () => {
		// 39C changed how much room the content column has, which moves every one of these
		// thresholds in window terms and none of them in container terms. That is the whole
		// argument for container queries, and it is worth one assertion that they survived a
		// phase that changed the rail's width out from under them.
		// Phase 64: the slab reflows by itself; only the four instruments step, on `home`.
		const style = styleOf(read('src/lib/HomeView.svelte'));
		expect(style).toMatch(/@container home \(max-width: 58rem\)/);
		expect(style).not.toMatch(/@media \(max-width/);
	});
});
