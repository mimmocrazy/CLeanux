/**
 * Phase 39D — the sub-tab strip scrolls instead of being clipped.
 *
 * Last of the four Phase 39 sub-phases. `InnerTabs`' `.segmented` is `inline-flex` at
 * `width: max-content` and never wraps — correct, because a segmented control that reflows onto
 * two lines stops being one track with one thumb travelling along it — but `PageHeader` had no
 * answer for a control wider than the header. `.app-shell { overflow: hidden }` simply cut the
 * overflow off, and what it cut off was reachable by neither pointer nor keyboard.
 *
 * Cleaner is the view that proves it: six segments (Apps, System & Trash, Dev Environments,
 * Leftovers, Large Files, Configs) come to roughly 640px, against a header that had ~518px
 * before Phase 39C collapsed the rail and ~642px after — i.e. clipped outright before, and
 * clipped by a hair at the 800px floor afterwards. "Configs" was the tab nobody could reach.
 * (Phase 39E's smaller perimeter took the header to ~696px at that floor, so the six segments
 * now fit with room to spare. The strip stays: the margin is ~50px, one longer label or a larger
 * UI scale spends it, and the fix costs nothing on a header whose tabs already fit.)
 *
 * The fix is one rule on `.tabs-row` plus one line in `InnerTabs`, and the assertions below are
 * mostly about what it must *not* disturb: the thumb is positioned from `offsetLeft`, measured
 * against `.segmented`, so making an ancestor scroll must leave `.segmented`'s own
 * `position: relative` / `width: max-content` / `inline-flex` intact or the thumb silently
 * detaches from the segment it is meant to sit under.
 *
 * Phase 61B replaced the segmented control with underline tabs and moved the scroll strip into
 * InnerTabs itself (`.tablist`): the tabs now share their row with a "not on this system"
 * disclosure whose menu drops below the strip, and an `overflow` on `PageHeader`'s `.tabs-row`
 * would clip it (`overflow-x: auto` forces `overflow-y` off `visible`). The CSS half of this file
 * was rewritten in place to that owner; the behavioural half — every tab reachable, the selection
 * scrolled into view on mount and on arrow keys, from the one effect that places the bar — is
 * unchanged.
 *
 * CSS is read from source: jsdom lays nothing out, so a rendered test cannot tell a scrolling
 * strip from a clipped one — the constraint `tests/phase-19a/tokens.test.ts` documents. The
 * behavioural half (scrollIntoView) is rendered, against the prototype stub `tests/setup.ts`
 * installs for jsdom's missing implementation.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import InnerTabs from '../../src/lib/InnerTabs.svelte';
import { CLEANER_SUBTABS } from '../../src/lib/sections';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const styleOf = (component: string) =>
	component.slice(component.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');

const PAGE_HEADER_SOURCE = read('src/lib/PageHeader.svelte');
const PAGE_HEADER = styleOf(PAGE_HEADER_SOURCE);
const INNER_TABS_SOURCE = read('src/lib/InnerTabs.svelte');
const INNER_TABS = styleOf(INNER_TABS_SOURCE);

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

afterEach(() => {
	vi.restoreAllMocks();
});

describe('the tab list is a horizontal scroll strip', () => {
	const tablist = block(INNER_TABS, '.tablist {');

	it('scrolls horizontally rather than letting the shell clip the overflow', () => {
		expect(tablist).toMatch(/overflow-x:\s*auto\s*;/);
		// A flex item's automatic minimum is its content width; without this the list never
		// becomes narrower than its tabs, so it never has anything to scroll.
		expect(tablist).toMatch(/min-width:\s*0\s*;/);
	});

	it('hides the scrollbar both ways, since app.css styles a bar globally', () => {
		// Permanent furniture under the tabs would read as a defect on the headers whose tabs
		// already fit. Reachability survives it: wheel, trackpad and drag all still scroll the
		// strip, and the control scrolls the selected tab in itself (below).
		expect(tablist).toMatch(/scrollbar-width:\s*none\s*;/);
		expect(block(INNER_TABS, '.tablist::-webkit-scrollbar')).toMatch(/display:\s*none\s*;/);
	});

	it('keeps the underline on the hairline even though it lives inside the scroller', () => {
		// The list reaches 1px over the strip's hairline and the bar sits at its bottom edge, so a
		// scroller (which clips at its own box) still draws the bar on the line, not above it.
		expect(tablist).toMatch(/margin-bottom:\s*-1px\s*;/);
		expect(block(INNER_TABS, '.bar {')).toMatch(/bottom:\s*0\s*;/);
		expect(block(INNER_TABS, '.tabs {')).toMatch(/border-bottom:\s*1px solid var\(--color-hairline\)/);
	});

	it('leaves every ancestor in the header unclipped, so the disclosure menu can drop below', () => {
		expect(block(PAGE_HEADER, '.tabs-row {')).not.toMatch(/overflow/);
		expect(block(PAGE_HEADER, '.page-header {')).not.toMatch(/overflow/);
		expect(block(INNER_TABS, '.tabs {')).not.toMatch(/overflow/);
		expect(block(INNER_TABS, '.more {')).toMatch(/flex-shrink:\s*0\s*;/);
	});
});

describe('the underline measures against the list it scrolls with', () => {
	it('positions the bar from the active tab’s offset inside the positioned list', () => {
		// `offsetLeft` is relative to the nearest positioned ancestor. The list is that ancestor
		// and the bar is inside it, so both share one origin and scroll together — drop
		// `position: relative` and the bar detaches from the tab it is meant to sit under.
		expect(block(INNER_TABS, '.tablist {')).toMatch(/position:\s*relative\s*;/);
		expect(block(INNER_TABS, '.bar {')).toMatch(/position:\s*absolute\s*;/);
		expect(INNER_TABS_SOURCE).toMatch(/bar = \{ left: button\.offsetLeft, width: button\.offsetWidth \}/);
	});

	it('never wraps the tabs onto a second line', () => {
		// Wrapped tabs would put the underline on one of two rows; the strip exists precisely so a
		// narrow window never needs that.
		expect(block(INNER_TABS, '.tablist {')).not.toMatch(/flex-wrap/);
		expect(block(INNER_TABS, '.tab {')).toMatch(/white-space:\s*nowrap\s*;/);
	});
});

describe('the control keeps the selected tab inside the strip', () => {
	const props = { tabs: CLEANER_SUBTABS, active: 'cache' as const, onSelect: () => {} };

	it('renders all six Cleaner sub-tabs, none of them hidden', () => {
		render(InnerTabs, props);

		const tabs = screen.getAllByRole('tab');
		expect(tabs.map((tab) => tab.textContent?.trim())).toEqual(
			CLEANER_SUBTABS.map((tab) => tab.label)
		);
		// The clipping this phase fixes was an ancestor's, never this component's own doing —
		// "Configs" was always in the DOM and always focusable; it just had nowhere to be drawn.
		for (const tab of tabs) {
			expect(tab).not.toHaveAttribute('hidden');
			expect(tab.getAttribute('aria-hidden')).toBeNull();
		}
	});

	it('scrolls the active segment into view, by the minimum the strip needs', () => {
		const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
		render(InnerTabs, { ...props, active: 'configs' });

		// 'nearest' on both axes: nothing moves when the tab is already visible, so a header
		// whose tabs fit pays nothing and no ancestor is scrolled just because this mounted.
		expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
	});

	it('follows the selection when the arrow keys move it, not only on mount', () => {
		// This is what makes the strip keyboard-navigable at a narrow window: `onKeydown` moves
		// the selection and focus, and the strip walks along behind it.
		let active: string = 'cache';
		const { rerender } = render(InnerTabs, {
			tabs: CLEANER_SUBTABS,
			active: 'cache' as const,
			onSelect: (id: string) => (active = id)
		});

		const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
		fireEvent.keyDown(screen.getByRole('tab', { name: 'System & Trash' }), { key: 'ArrowRight' });
		expect(active).toBe('dev');

		rerender({ tabs: CLEANER_SUBTABS, active: 'dev', onSelect: () => {} });
		expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
	});

	it('does it from the same effect that measures the bar, so the two never disagree', () => {
		// Both read `buttons[activeIndex]`. Splitting them into two effects would let a
		// re-measure land in a frame where the strip had not yet scrolled, which is exactly how
		// an underline ends up drawn under the wrong tab for one frame.
		const effect = /\$effect\(\(\) => \{([\s\S]*?)\n\t\}\);/.exec(INNER_TABS_SOURCE)?.[1] ?? '';
		expect(effect).toMatch(/bar = \{ left: button\.offsetLeft/);
		expect(effect).toMatch(/button\.scrollIntoView\(\{ block: 'nearest', inline: 'nearest' \}\)/);
	});
});
