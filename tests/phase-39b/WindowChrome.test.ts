/**
 * Phase 39B — the window's own shape, and the second scrollbar that should never have existed.
 *
 * The developer's smoke test of Phase 39A turned up three things about the window itself rather
 * than about what is drawn inside it:
 *
 *  1. Two scrollbars, and the app scrolling down into empty canvas. `.app-shell` was
 *     `height: 100vh` with `body { min-height: 100vh }` and no `overflow` rule above either of
 *     them. `100vh` is not the layout viewport once a horizontal scrollbar exists, and this app
 *     runs on a fractionally scaled display where a pixel of rounding is routine — so the
 *     document outgrew the viewport and became a scroll container next to `.content`.
 *  2. Square, hard corners. `decorations: false` means no window manager draws a frame, a radius
 *     or a shadow; without `transparent: true` there is not even a way to draw one ourselves.
 *  3. Resizing that only worked horizontally — covered by `ResizeHandles.test.ts`.
 *
 * The fix is two tokens, `--window-inset` and `--window-radius`, and the rule that *every*
 * full-bleed `position: fixed` layer wears them. That rule is what this file is really for: a
 * layer that keeps `inset: 0` paints an opaque square into the transparent margin, so the window
 * has square corners for exactly as long as that overlay is open — a bug that only appears while
 * a dialog is up, which is the kind that survives a screenshot review.
 *
 * jsdom resolves no custom properties and loads no `app.css`, so the CSS assertions read source
 * from disk, the idiom in this repository since Phase 21A. The store's own behaviour is checked
 * against a real render at the bottom.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const isMaximized = vi.hoisted(() => vi.fn().mockResolvedValue(false));
const toggleMaximize = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const onResized = vi.hoisted(() => vi.fn().mockResolvedValue(vi.fn()));

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ isMaximized, toggleMaximize, onResized })
}));

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

/**
 * Comments are stripped first: several of them quote the very literals under assertion — the
 * `#boot-fallback` rationale in `index.html` names the selector, and three components explain in
 * prose why `inset: 0` would be wrong.
 */
const uncommented = (source: string) =>
	source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');

/** A component's `<style>` block only — its markup and script never carry CSS. */
const styleOf = (component: string) => {
	const at = component.indexOf('<style>');
	return at === -1 ? '' : uncommented(component.slice(at));
};

/**
 * The declarations of the first rule whose selector list contains `selector`.
 *
 * Brace-matched rather than regex-captured: `@media`/`@container` blocks nest, and a
 * `[^}]*` capture would stop at the first inner brace and quietly assert against half a rule.
 */
function block(css: string, selector: string): string {
	const at = css.indexOf(selector);
	expect(at, `selector ${selector} not found`).toBeGreaterThan(-1);

	const open = css.indexOf('{', at);
	expect(open, `no rule body after ${selector}`).toBeGreaterThan(-1);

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

/**
 * The body of the innermost rule containing `index`.
 *
 * Used to walk from each `position: fixed` back out to the rule that declares it, so the
 * "no `inset: 0`" guard applies to fixed layers only. `WelcomeModal`'s `.step-content` is
 * `position: absolute; inset: 0` inside a `position: relative` wrapper, which is correct and must
 * stay — a blanket ban on the string would have failed on it for the wrong reason.
 */
function enclosingBody(css: string, index: number): string {
	const opens: number[] = [];
	for (let i = 0; i < index; i += 1) {
		if (css[i] === '{') opens.push(i);
		else if (css[i] === '}') opens.pop();
	}

	const open = opens.pop();
	expect(open, `no enclosing rule at offset ${index}`).toBeDefined();

	let depth = 0;
	for (let i = open as number; i < css.length; i += 1) {
		if (css[i] === '{') depth += 1;
		else if (css[i] === '}') {
			depth -= 1;
			if (depth === 0) return css.slice((open as number) + 1, i);
		}
	}

	throw new Error(`unbalanced braces at offset ${index}`);
}

/** Every `.svelte` file under `src/`, paired with its `<style>` block. */
function everyComponentStyle(): ReadonlyArray<[string, string]> {
	const src = join(ROOT, 'src');
	return readdirSync(src, { recursive: true, encoding: 'utf8' })
		.filter((entry) => entry.endsWith('.svelte'))
		.map((entry) => [entry, styleOf(readFileSync(join(src, entry), 'utf8'))]);
}

const APP_CSS = uncommented(read('src/app.css'));
const INDEX_HTML = uncommented(read('index.html'));
const APP_STYLE = styleOf(read('src/App.svelte'));
const CONFIRM_STYLE = styleOf(read('src/lib/ConfirmDialogShell.svelte'));
const WELCOME_STYLE = styleOf(read('src/lib/WelcomeModal.svelte'));
const DRAWER_STYLE = styleOf(read('src/lib/LogDrawer.svelte'));

/** The token values, read from `app.css` rather than hardcoded here — one source of truth. */
const ROOT_BLOCK = block(APP_CSS, ':root');
const INSET = /--window-inset:\s*([^;]+);/.exec(ROOT_BLOCK)?.[1].trim();
const RADIUS = /--window-radius:\s*([^;]+);/.exec(ROOT_BLOCK)?.[1].trim();

describe('window shape tokens', () => {
	it('defines both tokens on :root', () => {
		expect(INSET).toBeDefined();
		expect(RADIUS).toBeDefined();
		// A zero inset would leave the shadow nowhere to draw and the resize strip no width.
		expect(INSET).not.toMatch(/^0(px)?$/);
		expect(RADIUS).not.toMatch(/^0(px)?$/);
	});

	it('collapses both to zero when the window is maximized', () => {
		// On <html>, not <body>: `#boot-fallback` is a sibling of `#app`, and it needs the
		// override too.
		const maximized = block(APP_CSS, ":root[data-window-maximized='true']");
		expect(maximized).toMatch(/--window-inset:\s*0(px)?\s*;/);
		expect(maximized).toMatch(/--window-radius:\s*0(px)?\s*;/);
	});
});

describe('the document is not a scroll container', () => {
	it('pins html and body to the viewport with overflow hidden', () => {
		const root = block(APP_CSS, 'html,\nbody');
		expect(root).toMatch(/height:\s*100%\s*;/);
		expect(root).toMatch(/overflow:\s*hidden\s*;/);
	});

	it('leaves no 100vh anywhere in App.svelte', () => {
		// The regression this phase fixes. `.app-shell` is a fixed layer now; nothing in the app
		// should be sized against a viewport unit that disagrees with the layout viewport.
		expect(APP_STYLE).not.toMatch(/100vh/);
	});

	it('makes the root transparent so the window radius is the only thing painting corners', () => {
		const root = block(APP_CSS, 'html,\nbody');
		expect(root).toMatch(/background:\s*transparent\s*;/);
	});

	it('never lets :root repaint that transparency opaque again', () => {
		// Fix, round 5: `:root { background-color: var(--background) }` used to sit right here —
		// (0,1,0) beats `html`'s (0,0,1), so it silently overrode the rule above on every load,
		// painting the whole window opaque regardless of source order. `:root` may set `--color-*`
		// custom properties and text-level properties freely; it must never set a `background` or
		// `background-color` again, on pain of squaring every corner in the app back off.
		expect(ROOT_BLOCK).not.toMatch(/(?<!-)\bbackground(-color)?\s*:/);
	});
});

describe('every full-bleed fixed layer wears the window shape', () => {
	const layers: ReadonlyArray<[string, string, string]> = [
		['App.svelte', '.app-shell', APP_STYLE],
		['ConfirmDialogShell.svelte', '.backdrop', CONFIRM_STYLE],
		['WelcomeModal.svelte', '.backdrop', WELCOME_STYLE],
		['LogDrawer.svelte', '.backdrop', DRAWER_STYLE]
	];

	for (const [file, selector, css] of layers) {
		it(`${file} ${selector} is inset and rounded by the tokens`, () => {
			const rule = block(css, selector);
			expect(rule).toMatch(/position:\s*fixed\s*;/);
			expect(rule).toMatch(/inset:\s*var\(--window-inset\)\s*;/);
			expect(rule).toMatch(/border-radius:\s*var\(--window-radius\)\s*;/);
		});
	}

	it('leaves no fixed layer anywhere in the app on inset: 0', () => {
		// The whole point, and the reason this sweeps every component rather than the five layers
		// named above: one overlay that keeps `inset: 0` squares the window off while it is open,
		// and nothing else about the app looks wrong at the time. A future phase adding a sixth
		// full-bleed layer should fail here rather than ship a corner bug.
		for (const [path, css] of everyComponentStyle()) {
			for (const match of css.matchAll(/position:\s*fixed\s*;/g)) {
				const body = enclosingBody(css, match.index);
				expect(body, `${path}: a fixed layer still declares inset: 0`).not.toMatch(
					/inset:\s*0\s*;/
				);
			}
		}
	});

	it('gives the shell a shadow, since the window manager no longer draws one', () => {
		expect(block(APP_STYLE, '.app-shell')).toMatch(/box-shadow:/);
	});
});

describe('the pre-Svelte frames in index.html', () => {
	it('keeps the root transparent there too', () => {
		expect(block(INDEX_HTML, 'html,\n\t\t\tbody')).toMatch(/background:\s*transparent\s*;/);
	});

	it('gives the boot fallback the same shape, as literals', () => {
		// `app.css` has not loaded while this rule applies, so `var(--window-inset)` would resolve
		// to nothing. The literals have to be kept in step by hand — this test is what notices.
		const fallback = block(INDEX_HTML, '#boot-fallback');
		expect(fallback).toContain(`inset: ${INSET};`);
		expect(fallback).toContain(`border-radius: ${RADIUS};`);
	});
});

describe('tauri.conf.json', () => {
	const window = JSON.parse(read('src-tauri/tauri.conf.json')).app.windows[0];

	it('asks for a transparent, undecorated, resizable window', () => {
		expect(window.transparent).toBe(true);
		expect(window.decorations).toBe(false);
		expect(window.resizable).toBe(true);
	});

	it('declares no backgroundColor', () => {
		// An opaque background colour is painted by the compositor across the whole window
		// rectangle, corners included, and would defeat `transparent: true` outright.
		expect(window).not.toHaveProperty('backgroundColor');
	});
});

describe('windowChrome store', () => {
	let stop: (() => void) | null = null;

	beforeEach(async () => {
		isMaximized.mockClear().mockResolvedValue(false);
		toggleMaximize.mockClear().mockResolvedValue(undefined);
		onResized.mockClear().mockResolvedValue(vi.fn());
		const { windowChrome } = await import('../../src/lib/stores/windowChrome.svelte');
		await windowChrome.refresh();
	});

	afterEach(() => {
		stop?.();
		stop = null;
	});

	it('mirrors the flag onto <html> so CSS can match it', async () => {
		const { windowChrome } = await import('../../src/lib/stores/windowChrome.svelte');

		expect(document.documentElement.dataset.windowMaximized).toBe('false');

		isMaximized.mockResolvedValue(true);
		await windowChrome.refresh();

		expect(windowChrome.maximized).toBe(true);
		expect(document.documentElement.dataset.windowMaximized).toBe('true');
	});

	it('re-reads after toggling instead of assuming the request was honoured', async () => {
		const { windowChrome } = await import('../../src/lib/stores/windowChrome.svelte');

		isMaximized.mockResolvedValue(true);
		await windowChrome.toggleMaximize();

		expect(toggleMaximize).toHaveBeenCalledOnce();
		expect(windowChrome.maximized).toBe(true);
	});

	it('follows resizes it did not cause, and stops listening when told to', async () => {
		const { windowChrome } = await import('../../src/lib/stores/windowChrome.svelte');
		const unlisten = vi.fn();
		onResized.mockResolvedValue(unlisten);

		stop = windowChrome.watch();
		await vi.waitFor(() => expect(onResized).toHaveBeenCalled());

		// A tiling shortcut, a double-click on the drag region, a session being restored: none of
		// those go through our own button.
		isMaximized.mockResolvedValue(true);
		await (onResized.mock.calls[0][0] as () => void)();
		await vi.waitFor(() => expect(windowChrome.maximized).toBe(true));

		stop();
		stop = null;
		expect(unlisten).toHaveBeenCalledOnce();
	});

	it('survives having no Tauri window at all', async () => {
		const { windowChrome } = await import('../../src/lib/stores/windowChrome.svelte');
		isMaximized.mockRejectedValue(new Error('not a Tauri window'));

		await expect(windowChrome.refresh()).resolves.toBeUndefined();
	});
});
