/**
 * Phase 31G, item 6 — the header's own right edge drifted from the cards underneath it.
 *
 * Root cause: `.content` (the scroll container in `App.svelte`, `PageHeader`'s non-scrolling
 * sibling) only reserves width for the custom `::-webkit-scrollbar` track when a tab's content
 * is actually tall enough to scroll, which shifts every card's right edge left of the header's
 * own by that many pixels — but only on tabs that overflow. The fix has three parts, checked
 * source-level here since jsdom has no layout engine to verify actual pixel alignment (the same
 * limitation `tests/phase-21b/TableAlignment.test.ts` already carries for its own grid columns):
 *
 * 1. `--scrollbar-width` — a token in `app.css`'s primary `:root` block, so the scrollbar rule
 *    and `PageHeader`'s compensation read the same number rather than one drifting from the
 *    other if it's ever retuned.
 * 2. `scrollbar-gutter: stable` on `.content` — reserves that width unconditionally, so a short
 *    tab and a tall one agree on where the card edge falls, not just the ones that happen to
 *    overflow.
 * 3. `PageHeader`'s right padding adds that width back, so its own right edge lands in the same
 *    place the scrollbar-compensated cards do.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');
const APP_SOURCE = readFileSync(resolve(__dirname, '../../src/App.svelte'), 'utf8');
const HEADER_SOURCE = readFileSync(
	resolve(__dirname, '../../src/lib/PageHeader.svelte'),
	'utf8'
);

function rootBlock(css: string): string {
	// The primary :root block — the first one in the file, before any @media or other selector.
	return css.match(/^:root\s*\{([\s\S]*?)\n\}/m)?.[1] ?? '';
}

describe('a shared token, read by both the scrollbar rule and the header', () => {
	it('defines --scrollbar-width in the primary :root block, alongside the other design tokens', () => {
		expect(rootBlock(CSS)).toMatch(/--scrollbar-width:\s*6px;/);
	});

	it('has the ::-webkit-scrollbar rule read the token rather than a literal', () => {
		const rule = CSS.match(/::-webkit-scrollbar\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(rule).toContain('width: var(--scrollbar-width)');
		expect(rule).toContain('height: var(--scrollbar-width)');
	});
});

describe('.content reserves the scrollbar gutter unconditionally', () => {
	it('keeps a scroll track always present, so a short tab and a tall one agree', () => {
		// Phase 61B: `overflow-y: scroll` replaces `auto` + `scrollbar-gutter: stable` — WebKitGTK
		// does not reserve the gutter for a styled scrollbar on a page that fits, so the old pair
		// only agreed on paper. The claim is the same: the width is reserved on every tab.
		const style = APP_SOURCE.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
		const rule = style.match(/\n\t\.content\s*\{([^}]*)\}/)?.[1] ?? '';

		expect(rule).toContain('overflow-y: scroll');
	});
});

describe('PageHeader gives back exactly the scrollbar width on its right side only', () => {
	const style = HEADER_SOURCE.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
	const rule = style.match(/\.page-header\s*\{([^}]*)\}/)?.[1] ?? '';

	it('pads the right by the page gutter plus the scrollbar width, the left by the gutter alone', () => {
		// Phase 61B: the page gutter is the header's own inset again, matched by `main` below —
		// the asymmetry this phase introduced is unchanged: the right side gives back the
		// scrollbar width its scrolling sibling reserves.
		expect(rule).toMatch(
			/padding:\s*var\(--page-header-top\)\s+calc\(var\(--page-gutter\)\s*\+\s*var\(--scrollbar-width\)\)\s+0\s+var\(--page-gutter\)/
		);
	});

	it('is matched by the content below it, so the title and the first card share a left edge', () => {
		const app = APP_SOURCE.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
		const main = app.match(/\n\tmain\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(main).toMatch(/padding:\s*var\(--scroll-inset-top\)\s+var\(--page-gutter\)\s+var\(--shell-gutter\)/);
		// Phase 64: nothing for a sticky head to cancel. WebKitGTK and Chromium disagree about padding.
		expect(main).toMatch(/--scroll-inset-top:\s*0px/);
	});
});
