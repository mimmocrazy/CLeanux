/**
 * Phase 24I, item 4 — the "Procs" sort-header button rendered with a solid dark background.
 *
 * Root cause: `ProcessList.svelte` built each header's class dynamically as
 * `class="header {column.id}"`, and the Processes column's `id` happened to be the literal
 * string `"processes"`. A rule meant only for the expanded sub-process `<ul>` —
 * `.processes { background: var(--color-surface-2); ... }` — matched that button too, because
 * Svelte's scoped CSS matches by class name against any element in the template, not by which
 * element the author had in mind. This was misdiagnosed once already in Phase 24H (which fixed
 * a different, unrelated `.processes` concern) — this file pinned the actual selector fix so a
 * future edit couldn't reintroduce the collision by re-widening the selector back to `.processes`.
 *
 * Phase 30 removed the Procs column outright (with Fds and Threads, as noise), so the one side
 * the collision could reach — a `.header.processes` button — no longer exists; that half of this
 * file's coverage is retired below rather than kept testing a button that is gone. The source-
 * level guard stays: `ul.processes` is still the expanded-list wrapper, and nothing stops some
 * future column from picking `processes` as an `id` again.
 *
 * Phase 61C rebuilt the list as a table: expanded processes are `tr.process` rows and the
 * `ul.processes` wrapper is gone, so the positive half (its background) is retired. The guard
 * against a bare `.processes` selector stays.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src/lib');

function styleOf(file: string): string {
	const source = readFileSync(join(SRC, file), 'utf8');
	return source.slice(source.indexOf('<style>'));
}

describe('ProcessList.svelte — source: the processes selector is tag-qualified', () => {
	const style = styleOf('ProcessList.svelte');


	it('never leaves a bare .processes selector that could re-match a header button', () => {
		// A bare `.processes {` (not `ul.processes {`, not `.processes li` / `.processes li:hover`)
		// is exactly the collision this phase fixed — guard against it reappearing, even though
		// the specific button that once collided (Procs) no longer exists after Phase 30.
		expect(style).not.toMatch(/(?<!ul)(?<!\.processes li)\.processes\s*\{/);
	});
});
