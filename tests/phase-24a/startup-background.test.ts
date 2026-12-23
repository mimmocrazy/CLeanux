/**
 * Phase 24A — no white flash before the first paint.
 *
 * Two layers, applied together per the plan: `index.html` paints the app's actual dark canvas
 * colour before any script runs, and `tauri.conf.json` tells the webview to start with that
 * same background rather than its own default white — so even the sliver of time between
 * window creation and the first CSS applying is already dark. A Rust-side
 * `WebviewWindowBuilder::background_color()` fallback is deliberately not added here; the plan
 * calls for it only if a real cold-start (`make dev`) still shows a flash, per
 * `tests/phase-24a/smoke.md`.
 *
 * Phase 31G realigned the literal from `#0d0f12` to `#0a0a0d` — `app.css`'s actual
 * `--color-canvas` value (case-folded; hex is case-insensitive) — while adding the boot-loader
 * fallback markup to `index.html`. The two had drifted apart since Phase 16C moved the palette
 * to a deeper OLED near-black without this pre-mount literal following it.
 *
 * Phase 39B removed the second of the two layers. `backgroundColor` is painted by the compositor
 * across the whole window rectangle, corners included, so it is exactly what `transparent: true`
 * has to defeat for the window to have rounded corners at all — and with the window undecorated,
 * this stylesheet is the only thing that draws them. The requirement it served has not gone away,
 * it moved: the dark canvas is now painted by `#boot-fallback`, which is inset and rounded like
 * every other full-bleed layer in the app. Both halves are asserted below.
 *
 * Phase 61A stopped pinning the literal here: the expected colour is read out of `app.css`'s
 * own `--color-canvas`, so the boot frame cannot drift from the palette again the way it did
 * between 16C and 31G.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const INDEX_HTML = readFileSync(join(ROOT, 'index.html'), 'utf8');
const TAURI_CONF = JSON.parse(readFileSync(join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'));
const APP_CSS = readFileSync(join(ROOT, 'src/app.css'), 'utf8');
const CANVAS = (APP_CSS.match(/--color-canvas:\s*(#[0-9a-fA-F]{6})/)?.[1] ?? '').toLowerCase();

function escape(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

describe('index.html paints the dark canvas before Svelte mounts', () => {
	it('reads a canvas colour out of app.css to compare against', () => {
		expect(CANVAS).toMatch(/^#[0-9a-f]{6}$/);
	});

	it("declares app.css's canvas as the background inside <head>", () => {
		const head = INDEX_HTML.match(/<head>([\s\S]*?)<\/head>/)?.[1] ?? '';
		expect(head).toMatch(new RegExp(`background:\\s*${escape(CANVAS)}`, 'i'));
	});

	it('the background style appears before the app script tag', () => {
		const styleIndex = INDEX_HTML.toLowerCase().indexOf(CANVAS);
		const scriptIndex = INDEX_HTML.indexOf('/src/main.ts');
		expect(styleIndex).toBeGreaterThan(-1);
		expect(scriptIndex).toBeGreaterThan(-1);
		expect(styleIndex).toBeLessThan(scriptIndex);
	});
});

describe('tauri.conf.json leaves the window transparent instead (Phase 39B)', () => {
	const [window] = TAURI_CONF.app.windows;

	it('declares no backgroundColor', () => {
		// Superseded, not dropped: an opaque window background is painted across the full
		// rectangle and would square off the corners the app now draws for itself.
		expect(window).not.toHaveProperty('backgroundColor');
	});

	it('asks for a transparent window, which is what makes that safe', () => {
		expect(window.transparent).toBe(true);
	});

	it('still paints the dark canvas before the first script, from index.html', () => {
		// The requirement Phase 24A wrote this file for. `#boot-fallback` is what carries it now.
		// HTML comments are stripped first — the rationale above the rule names the selector.
		const markup = INDEX_HTML.replace(/<!--[\s\S]*?-->/g, '');
		const fallback = markup.slice(markup.indexOf('#boot-fallback'));
		expect(fallback.slice(0, fallback.indexOf('}'))).toMatch(new RegExp(`background:\\s*${escape(CANVAS)}`, 'i'));
	});
});
