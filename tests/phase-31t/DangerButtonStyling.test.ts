/**
 * Phase 31T — danger buttons read loud red at rest, everywhere.
 *
 * Most destructive buttons faded to transparent at rest and only turned solid-red on hover;
 * `ProcessList.svelte`'s `.terminate` and `SocketList.svelte`'s `.kill-port` (both fixed in
 * Phase 31P) were already loud red at rest. This makes that the one formula app-wide: a
 * `color-mix(...) 10%` tinted background and a `45%` border at rest, a solid `--color-danger`
 * fill with `--color-canvas` text on hover. Source-regex over the 9 files a repo-wide audit
 * found still on the old formula (tell: a `12%`-tinted background appearing only in `:hover`,
 * transparent at rest).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Phase 61C: AutostartList and UnitsList (the old AutostartCard and UnitsCard) left this list —
// their Disable is a ghost row verb, and the red lives in StartupConfirmDialog, the confirm step.
// CleanupView went the same way: its per-category Clean buttons became the selection bar's
// "Delete…", and the red lives in CleanupConfirmDialog. DpkgView, FlatpakUnusedList and
// SnapRevisionsList followed: "Purge…", "Clean…" and "Remove…" are quiet verbs, and the red is
// their confirm dialogs'.
// Phase 61D: DiskTree followed — "Delete selected…" is a quiet verb, and the red is
// DiskDeleteConfirmDialog's.
// Phase 61D: ContainerRow and DockerCleanupCard followed — "Delete…", "Remove selected…" and
// "Prune build cache…" are quiet verbs, and the red is their confirm dialogs'. That emptied the
// list this file once pinned the loud formula over; what is left guards that it stays empty.

function read(path: string): string {
	return readFileSync(join(process.cwd(), path), 'utf8');
}

describe('danger buttons — reference formula untouched', () => {
	// Phase 61C: ProcessList left this list — its Quit is a ghost row verb and the red moved into
	// the confirm dialog (red only in the confirm step, the user's Spec Sheet decision).
	// Phase 61D: SocketList left too — "Free port…" is a ghost verb; the red is FreePortDialog's.
	it.each([
		'src/lib/SocketList.svelte',
		'src/lib/ContainerRow.svelte',
		'src/lib/DockerCleanupCard.svelte',
		'src/lib/DockerView.svelte'
	])('%s carries no danger formula of its own any more', (path) => {
		expect(read(path)).not.toContain('--color-danger');
	});
});
