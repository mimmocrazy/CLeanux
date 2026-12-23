/**
 * Phase 24I, item 3 — the Logs modal was anchored to the bottom-left instead of centered.
 *
 * `LogDrawer.svelte`'s `.backdrop` used `align-items: flex-end`, unlike every other modal in
 * the app (`ConfirmDialogShell.svelte`'s `.backdrop` uses `align-items: center`). This pins the
 * fix and the app-wide convention it now matches.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src/lib');

function styleOf(file: string): string {
	const source = readFileSync(join(SRC, file), 'utf8');
	return source.slice(source.indexOf('<style>'));
}

describe('LogDrawer.svelte — modal centering', () => {
	it('centers .backdrop instead of anchoring it to the bottom', () => {
		const style = styleOf('LogDrawer.svelte');
		const backdrop = style.match(/\.backdrop\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(backdrop).toMatch(/align-items:\s*center/);
		expect(backdrop).not.toMatch(/align-items:\s*flex-end/);
	});

	it('matches ConfirmDialogShell.svelte, the app-wide centered-dialog convention', () => {
		const drawerBackdrop = styleOf('LogDrawer.svelte').match(/\.backdrop\s*\{([^}]*)\}/)?.[1] ?? '';
		const dialogBackdrop =
			styleOf('ConfirmDialogShell.svelte').match(/\.backdrop\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(drawerBackdrop).toMatch(/align-items:\s*center/);
		expect(dialogBackdrop).toMatch(/align-items:\s*center/);
	});
});
