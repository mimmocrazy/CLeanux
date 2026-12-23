/**
 * Phase 39B refinement — one perimeter, not two.
 *
 * After the first 39B build the developer looked at the window and asked for two things: a
 * softer, macOS-like corner, and the nav rail's frame to agree with the cards to its right —
 * *"assicurati che i margini perimetrali (soprattutto in basso e in alto) del container della
 * NavRail a sinistra siano perfettamente allineati con le card e i componenti della vista a
 * destra."*
 *
 * They did not agree. The rail island carried a hand-picked `0.6rem` margin while `main` and
 * `PageHeader` frame their content with `--space-6` (1.5rem), so the rail ran 0.9rem lower than
 * the last card and its left gap was a different number again. The fix is not a nicer literal —
 * it is the *same token*, so the two frames cannot drift apart the next time either is retuned.
 *
 * Three relationships have to hold together, and each of them is invisible in isolation:
 *
 *  - the rail's margin is the window's shared perimeter token, not a number of its own;
 *  - `Titlebar`'s top offset is that same token, or the rail's brand block and the window
 *    controls end up on different lines (the rail starts lower than the strip does);
 *  - that offset is `padding`, not `margin` — `data-tauri-drag-region` is on the titlebar
 *    element, so a margin would hand those pixels back to `.app-shell` and leave a dead band at
 *    the top of the window where dragging does nothing.
 *
 * Phase 39E renamed that token and moved two of the rail's four sides. `--space-6` was the right
 * *idea* — one number for the whole window — but it was still being copied into five rules, and
 * the copy that was never made is the one that mattered: `main`'s padding is inside the scrolled
 * content, so the scroll viewport itself had no right or bottom edge and the cards ran under the
 * window's rounded corner. The perimeter is `--shell-gutter` now and lives on `.app-shell`, which
 * is the box that actually clips. The three relationships above are unchanged; only the names and
 * the owners are. `tests/phase-39e/ShellPerimeter.test.ts` covers what moved.
 *
 * Phase 61B moved the perimeter one box in (`.app-shell-clip`, so the clip no longer cuts the
 * floating rail's shadow), gave the page its own inner gutter (`--page-gutter`, on both `main` and
 * `PageHeader`), and rebuilt the window controls as a thin overlay sized from `--control-sm`.
 * The three relationships above survive unchanged and are still pinned here; the values that
 * changed with the shell were rewritten in place and are listed in `docs/phases/phase-61b.md`.
 *
 * jsdom resolves no custom properties, so this reads source, as everything CSS in this repository
 * has since Phase 21A.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const styleOf = (component: string) =>
	component.slice(component.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');

const RAIL = styleOf(read('src/lib/NavRail.svelte'));
const TITLEBAR = styleOf(read('src/lib/Titlebar.svelte'));
const APP = styleOf(read('src/App.svelte'));
const PAGE_HEADER = styleOf(read('src/lib/PageHeader.svelte'));

/** The declarations of the first rule whose selector list contains `selector`. */
function block(css: string, selector: string): string {
	const open = css.indexOf('{', css.indexOf(selector));
	expect(open, `selector ${selector} not found`).toBeGreaterThan(-1);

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

describe('the rail island and the content share one frame', () => {
	const rail = block(RAIL, '.rail');

	it('frames the rail with the window’s shared perimeter token', () => {
		// Phase 39E: top only. Left and bottom are the shell's padding (Phase 61B: on
		// `.app-shell-clip`), which frames both columns at once; right is absent, because the gap to
		// the cards is the content column's own padding-left — the same token once more.
		expect(rail).toMatch(/margin-top:\s*var\(--shell-gutter\)\s*;/);
		expect(rail).not.toMatch(/margin(-right|-left|-bottom)?:/);
	});

	it('leaves no hand-picked literal margin behind on the rail', () => {
		// The 0.6rem this island shipped with is exactly the kind of number that drifts: it was
		// chosen for the rail alone and answered to nothing else in the window.
		expect(rail).not.toMatch(/margin[^:]*:[^;]*\d*\.?\d+rem/);
	});

	it('is the token the whole content column is framed by', () => {
		// The shell frames both columns, the content column declares the gap between them. What the
		// rail sits against is the content column's padding-left, and both are the same token.
		expect(block(APP, '.app-shell-clip')).toMatch(
			/padding:\s*0\s+var\(--shell-gutter\)\s+var\(--shell-gutter\)\s*;/
		);
		expect(block(APP, '.content-column')).toMatch(/padding-left:\s*var\(--shell-gutter\)\s*;/);
	});

	it('insets the header and the content by one page gutter, so they start on one line', () => {
		// Phase 61B: the page keeps a margin inside the frame, and the header (a non-scrolling
		// sibling) and `main` (inside the scroll) declare the same token for it. The header still
		// owes Phase 31G's scrollbar width on the right.
		expect(block(APP, 'main')).toMatch(
			/padding:\s*var\(--scroll-inset-top\)\s+var\(--page-gutter\)\s+var\(--shell-gutter\)\s*;/
		);
		// Phase 64: nothing for a sticky head to cancel. WebKitGTK and Chromium disagree about padding.
		expect(block(APP, 'main')).toMatch(/--scroll-inset-top:\s*0px/);
		expect(block(PAGE_HEADER, '.page-header')).toMatch(
			/padding:\s*var\(--page-header-top\)\s+calc\(var\(--page-gutter\)\s*\+\s*var\(--scrollbar-width\)\)\s+0\s+var\(--page-gutter\)\s*;/
		);
	});
});

describe('both columns still start on the same line', () => {
	const titlebar = block(TITLEBAR, '.titlebar');

	it('puts the window controls in the corner, by the token the rail is inset by', () => {
		// Phase 66: out over the shell's perimeter on both sides, back in by half a gutter. The
		// glyph is another half inside its button, so it lines up with the rail card's own margin.
		expect(titlebar).toMatch(/top:\s*calc\(-1 \* var\(--shell-gutter\)\)\s*;/);
		expect(titlebar).toMatch(/right:\s*calc\(-1 \* var\(--shell-gutter\)\)\s*;/);
		expect(titlebar).toMatch(/padding:\s*0\s+calc\(var\(--shell-gutter\) \/ 2\)\s*;/);
	});

	it('sizes the strip so the buttons keep the same distance from the top as from the right', () => {
		// Border-box is global (`app.css`) and the buttons are centred: half a gutter above them.
		expect(titlebar).toMatch(
			/height:\s*calc\(var\(--control-sm\)\s*\+\s*var\(--shell-gutter\)\)\s*;/
		);
	});

	it('keeps the buttons above the drag edge they now overlap', () => {
		expect(block(TITLEBAR, '.controls')).toMatch(/position:\s*relative\s*;/);
	});

	it('uses padding rather than margin, so the drag region still reaches the top edge', () => {
		// `data-tauri-drag-region` is on this element. A margin would give those pixels back to
		// the shell, where nothing listens, and dragging the window by its very top would stop
		// working for everything below the resize handle.
		expect(titlebar).not.toMatch(/margin-top:/);
		expect(read('src/lib/Titlebar.svelte')).toContain('data-tauri-drag-region');
	});
});

describe('Phase 40 round 8 — the traffic light lights up on hover, shape unchanged', () => {
	// Round 7 tried a permanent coloured dot per control. The developer's correction: keep the
	// exact icons, sizes and flat-neutral rest state from before that round — the only thing that
	// should change colour is the hover state, the same way `.control-close` already went red on
	// hover. This describe block replaces round 7's dot-based one entirely.

	it('keeps the original icon sizes and the flat glyph button, not a coloured dot', () => {
		const markup = read('src/lib/Titlebar.svelte');
		expect(markup).not.toContain('class="dot');
		expect(markup).toMatch(/<Minus size=\{16\}/);
		expect(markup).toMatch(/<X size=\{16\}/);
	});

	it('stays flat at rest: no fill until the pointer is on a control', () => {
		expect(block(TITLEBAR, '.control {')).toMatch(/background:\s*transparent\s*;/);
	});

	it('lights minimize up amber and maximize up green on hover, mirroring how close already goes red', () => {
		expect(block(TITLEBAR, '.control-minimize:hover')).toMatch(
			/background:\s*var\(--color-check-text\)\s*;/
		);
		expect(block(TITLEBAR, '.control-maximize:hover')).toMatch(
			/background:\s*var\(--color-safe-text\)\s*;/
		);
		expect(block(TITLEBAR, '.control-close:hover')).toMatch(
			/background:\s*var\(--color-danger\)\s*;/
		);
	});

	it('keeps the button hit box on the control token the header reserves room for', () => {
		// Phase 61B: one square `--control-sm` per control. Phase 61D.3 moved the title below the
		// controls' band, so the header's clearance is now vertical: `--page-header-top` is computed
		// from the same token, and `--titlebar-reserve` is zero.
		const control = block(TITLEBAR, '.control {');
		expect(control).toMatch(/width:\s*var\(--control-sm\)\s*;/);
		expect(control).toMatch(/height:\s*var\(--control-sm\)\s*;/);
		expect(read('src/app.css')).toMatch(/--page-header-top:\s*calc\(var\(--control-sm\)/);
		expect(read('src/app.css')).toMatch(/--titlebar-reserve:\s*0px/);
	});

	it('marks up each control with the class its coloured hover rule targets', () => {
		const markup = read('src/lib/Titlebar.svelte');
		expect(markup).toMatch(/class="control control-minimize"/);
		expect(markup).toMatch(/class="control control-maximize"/);
		expect(markup).toMatch(/class="control control-close"/);
	});
});

describe('the softer corner the developer asked for', () => {
	const radius = /--window-radius:\s*([^;]+);/.exec(read('src/app.css'))?.[1].trim();

	it('rounds the window to 16px', () => {
		expect(radius).toBe('16px');
	});

	it('stays inside the inset, so the shadow can wrap the curve', () => {
		const inset = /--window-inset:\s*(\d+)px;/.exec(read('src/app.css'))?.[1];
		expect(Number(inset)).toBeGreaterThan(0);
		// Not a hard geometric requirement, but a radius far larger than the margin it curves
		// inside starts clipping the shadow square at the corner.
		expect(Number(radius?.replace('px', ''))).toBeLessThanOrEqual(2 * Number(inset));
	});
});

/**
 * Phase 40 round 3 — the developer's `getComputedStyle` dump on their own machine
 * (`{radius: "16px", inset: "10px", isMaximized: "false"}`) confirmed the tokens above were
 * already resolving correctly, and their screenshots put the right-hand content flush with the
 * "Home" nav item rather than with the rail card's own top edge above it.
 *
 * Two independent fixes, not one:
 *
 *  - Square corners on `.app-shell` despite the correct tokens is a WebKitGTK compositing gap,
 *    not a cascade bug: `.boot-loader` draws the identical inset/radius shape and — per the
 *    developer's own screenshots — renders it correctly rounded, and the one relevant difference
 *    is that it already carries `transform: translateZ(0)` (Phase 32, for animation smoothness).
 *    `.app-shell` gets the same promotion here. **Round 4 correction:** the developer tested this
 *    live and the corners stayed square — `.boot-loader` was never a fair comparison, since it has
 *    no children and nothing to clip. The real defect is WebKit bug 77572: `overflow: hidden` does
 *    not reliably clip a box's children to its own `border-radius`. See
 *    `tests/phase-39b/WindowChrome.test.ts` and the "app shell gets its own compositor layer"
 *    describe below for what round 4 actually did — `.app-shell` itself is untouched, and a new
 *    `.app-shell-clip` wrapper clips the real children via `clip-path` instead.
 *  - The alignment gap is exactly `Titlebar`'s flow height: `PageHeader`'s title box top and the
 *    rail's "Home" item box top both land on 68px by construction (60px of titlebar strip + 8px
 *    of `PageHeader`'s own padding-top, versus 12px of rail margin + 48px of brand block + 8px of
 *    rail-nav padding) — not a visual illusion, a token coincidence. Closing it for real means
 *    `Titlebar` leaving flow, which is the architectural change the developer approved
 *    ("Titlebar overlay assoluto") rather than a padding tweak on `PageHeader` alone.
 */
describe('Phase 40 round 4 — the clip moves off .app-shell, the shadow does not', () => {
	it('leaves .app-shell exactly as WindowChrome.test.ts pins it, transform included nowhere', () => {
		// Round 3's `transform: translateZ(0)` didn't fix the corners (the developer tested it
		// live) and round 4 doesn't replace it with anything on this rule — `.app-shell` was never
		// the broken part; its own background/border-radius/box-shadow always painted correctly.
		const appShell = block(APP, '.app-shell');
		expect(appShell).not.toMatch(/transform:/);
		expect(appShell).toMatch(/position:\s*fixed\s*;/);
		expect(appShell).toMatch(/overflow:\s*hidden\s*;/);
		expect(appShell).toMatch(/box-shadow:/);
	});

	it('gives .app-shell-clip the clip-path that actually clips children to the window radius', () => {
		// clip-path also clips an element's own box-shadow (overflow: hidden famously does not),
		// so this has to live on a wrapper with no shadow of its own to lose — not on `.app-shell`.
		const clip = block(APP, '.app-shell-clip');
		expect(clip).toMatch(/clip-path:\s*inset\(0 round var\(--window-radius\)\)\s*;/);
		expect(clip).not.toMatch(/box-shadow:/);
	});

	it('nests .app-shell-clip between .app-shell and its two columns in the markup', () => {
		expect(read('src/App.svelte')).toMatch(
			/<div class="app-shell">[\s\S]*?<div class="app-shell-clip"[^>]*>[\s\S]*?<NavRail/
		);
	});
});

describe('Phase 40 round 3 — the header column starts where the rail card does', () => {
	it('gives the content column the same margin-top token the rail is inset by', () => {
		expect(block(APP, '.content-column')).toMatch(/margin-top:\s*var\(--shell-gutter\)\s*;/);
	});

	it('makes the content column a positioned ancestor for the titlebar overlay', () => {
		expect(block(APP, '.content-column')).toMatch(/position:\s*relative\s*;/);
	});

	it('takes the titlebar out of flow and re-anchors it on the band it always occupied', () => {
		const titlebar = block(TITLEBAR, '.titlebar');
		expect(titlebar).toMatch(/position:\s*absolute\s*;/);
		// Cancels the content column's margin-top exactly, so this strip's box still reaches the
		// window's top edge — the drag region with it.
		expect(titlebar).toMatch(/top:\s*calc\(-1 \* var\(--shell-gutter\)\)\s*;/);
		expect(titlebar).toMatch(/left:\s*0\s*;/);
		expect(titlebar).toMatch(/right:\s*calc\(-1 \* var\(--shell-gutter\)\)\s*;/);
	});

	it('reclaims drag area on PageHeader itself, without touching its interactive children', () => {
		// `data-tauri-drag-region` does not cascade to descendants (Tauri's own docs), so the
		// search/toolbar buttons rendered into `.actions` stay clickable.
		expect(read('src/lib/PageHeader.svelte')).toMatch(
			/<header class="page-header" class:scrolled data-tauri-drag-region>/
		);
	});

	it('reserves clearance in the title row for the overlaid window controls', () => {
		// Phase 61B: the footprint is a token (`--titlebar-reserve`: three controls, their gaps, the
		// strip's own gutter and a breath) rather than the 7.05rem literal it replaced, so
		// `.actions`, right-aligned in the same row, can never run underneath the controls.
		expect(block(PAGE_HEADER, '.title-row')).toMatch(/padding-right:\s*var\(--titlebar-reserve\)\s*;/);
	});
});
