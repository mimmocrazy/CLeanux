/**
 * Phase 39B — the window capability list, pinned exactly.
 *
 * Everything privileged in this app goes through `cleanux-helper` over polkit, never through the
 * webview. That leaves this file as the app's *other* whitelist: what the unprivileged UI is
 * allowed to ask the Tauri runtime for. It has stayed short by intent, and the way it stays short
 * is that widening it fails a test rather than passing review as a two-line diff.
 *
 * This phase adds exactly one permission. `core:window:allow-start-resize-dragging` hands the
 * window manager a resize drag on this window and grants nothing else — no state read, no
 * filesystem, no reach into another window. It is needed because the window is undecorated, so
 * tao's own 5px hit-test band is the only alternative and it never fires along an edge the
 * webview covers (see `ResizeHandles.test.ts` for the full account).
 *
 * Phase 40 round 6 adds two more, in the same family. `Titlebar.svelte` and `PageHeader.svelte`
 * have carried `data-tauri-drag-region` since Phase 39B/40 round 3 — Tauri's own injected script
 * invokes `plugin:window|start_dragging` on every mousedown there and `plugin:window|
 * internal_toggle_maximize` on every double-click, and the ACL was silently rejecting both calls
 * the entire time because neither `core:window:allow-start-dragging` nor
 * `core:window:allow-internal-toggle-maximize` had ever been granted — the window could not be
 * moved by dragging at all. The developer found this live, the same day as round 5's `:root`
 * fix. Both are window-only mutations, same attack-surface class as the resize-drag permission
 * above.
 *
 * The assertion is a whole-array equality on purpose, not a `toContain`: a `toContain` would let
 * a future phase add `core:window:allow-set-always-on-top` or a filesystem scope without anything
 * going red.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const capability = JSON.parse(
	readFileSync(resolve(__dirname, '../../src-tauri/capabilities/main.json'), 'utf8')
);

describe('main window capability', () => {
	it('grants exactly these permissions and nothing else', () => {
		expect(capability.permissions).toEqual([
			'core:default',
			'core:window:allow-close',
			'core:window:allow-minimize',
			'core:window:allow-toggle-maximize',
			'core:window:allow-is-maximized',
			'core:window:allow-start-resize-dragging',
			'core:window:allow-start-dragging',
			'core:window:allow-internal-toggle-maximize',
			'core:webview:allow-set-webview-zoom'
		]);
	});

	it('applies to the main window only', () => {
		expect(capability.windows).toEqual(['main']);
	});

	it('carries no shell, filesystem or process permission', () => {
		// None of these belong in the webview under any circumstance: the privileged path is the
		// polkit helper, and a capability granting them here would route around it entirely.
		for (const permission of capability.permissions as string[]) {
			expect(permission).not.toMatch(/^(shell|fs|process|http):/);
		}
	});

	it('explains itself, including why the list is pinned', () => {
		// The description is where a reviewer looks first. A permission added without a word about
		// it is the thing this phase is trying to make impossible.
		expect(capability.description).toContain('start-resize-dragging');
		expect(capability.description).toContain('start-dragging');
		expect(capability.description).toContain('internal-toggle-maximize');
		expect(capability.description).toContain('tests/phase-39b/Capability.test.ts');
	});
});
