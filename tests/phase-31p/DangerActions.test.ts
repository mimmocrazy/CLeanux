/**
 * Phase 31P, item 3 — every kill/terminate action reads as dangerous at rest, not only on hover.
 *
 * `SocketList.svelte`'s `.kill-port` was already danger-red border and text at rest, filling
 * solid red on hover — but its own background was `transparent`, so "always visible... with a
 * dedicated semi-transparent background" wasn't quite true of it either. `ProcessList.svelte`'s
 * `button.terminate` used the legacy `--danger`/`--border`/`inherit` aliases and only turned red
 * on `:hover` — at rest it read as a plain neutral outline button, indistinguishable from the
 * quiet `.override` toggle beside it. Both buttons now share one formula: a resting
 * `color-mix()` danger-tinted border and background, danger-red text, and a solid-red fill with
 * canvas-coloured text on hover.
 *
 * Phase 61C retired the ProcessList half. The user's decision for the Spec Sheet screens is that
 * red appears only inside the confirm step, never as a wall down a list: Quit is a ghost row
 * verb now, and the red lives in `TerminateDialog`'s confirm button. Phase 61D did the same for
 * Ports: "Free port…" is a ghost row verb, and the red lives in `FreePortDialog`'s confirm.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const SOCKET_LIST = readFileSync(join(SRC, 'lib/SocketList.svelte'), 'utf8');
const SOCKET_STYLE = SOCKET_LIST.slice(SOCKET_LIST.indexOf('<style>'));

describe('SocketList: freeing a port is a quiet verb, and the red waits in the dialog', () => {
	it('paints nothing on the row in the danger colour', () => {
		expect(SOCKET_STYLE).not.toContain('--color-danger');
		expect(SOCKET_LIST).not.toContain('btn-danger');
	});

	it('offers the action as a ghost button that opens the dialog', () => {
		expect(SOCKET_LIST).toMatch(/class="btn btn-sm btn-ghost free-port"/);
	});

	it('keeps the destructive confirm inside FreePortDialog', () => {
		const dialog = readFileSync(join(SRC, 'lib/FreePortDialog.svelte'), 'utf8');
		expect(dialog).toMatch(/class="btn btn-destructive"[^>]*>\{t\('Quit'\)\}</);
	});
});
