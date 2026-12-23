/**
 * Phase 31P, item 2 — disclosure chevrons stop reading as "go to another screen."
 *
 * A chevron trailing a row (after its label, as both of these sit) is the "this row navigates
 * elsewhere" idiom used everywhere from Settings apps to `NavRail`'s own leaf items before this
 * phase; a right-pointing rest state read that way even though both toggles only expand the row
 * in place. Fixed by pointing down at rest and swinging to the opposite direction on open —
 * `NavRail.svelte` swaps its icon for `ChevronDown` (already the codebase's own disclosure icon,
 * used unrotated by `Select.svelte`'s dropdown trigger); `ProcessList.svelte` keeps its literal
 * `›` glyph but rotates it 90° at rest instead of 0°.
 *
 * `DiskTree.svelte`'s own `.twist` is untouched and unasserted here — it sits *before* its row's
 * label (the VSCode/Finder leading-disclosure position), which already reads correctly, and the
 * developer scoped this phase to NavRail and ProcessList only.
 *
 * Phase 61B retired the NavRail half: the rail lost its sub-view tree, and with it the only
 * chevron it had (`tests/phase-61b/NavRail.test.ts` pins that no chevron is left).
 *
 * Phase 61C moved ProcessList's chevron to the *leading* edge of the row, before the icon and
 * name — the position this file already called correct for `DiskTree`'s `.twist`. In that
 * position the convention is the opposite one: rest pointing right, turn down on open. What
 * stays pinned is the point of 31P: the chevron can't be read as "go elsewhere", because it no
 * longer trails the row, and it turns in place rather than navigating.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const PROCESS_LIST = readFileSync(join(SRC, 'lib/ProcessList.svelte'), 'utf8');
const PROCESS_STYLE = PROCESS_LIST.slice(PROCESS_LIST.indexOf('<style>'));

describe('ProcessList: the group-expand chevron leads the row and turns in place', () => {
	it('sits before the application icon and name, not after them', () => {
		const row = PROCESS_LIST.slice(PROCESS_LIST.indexOf('class="group"'));
		const disclose = row.indexOf('class="disclose');
		const icon = row.indexOf('<AppIcon');
		const name = row.indexOf('class="app-name"');
		expect(disclose).toBeGreaterThan(-1);
		expect(disclose).toBeLessThan(icon);
		expect(icon).toBeLessThan(name);
	});

	it('rests unrotated and turns 90deg to point down on open', () => {
		const rest = PROCESS_STYLE.match(/(?:^|\n)\t\.disclose\s*\{([^}]*)\}/)?.[1] ?? '';
		const open = PROCESS_STYLE.match(/(?:^|\n)\t\.disclose\.open\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(rest).not.toMatch(/transform:\s*rotate/);
		expect(open).toMatch(/transform:\s*rotate\(90deg\)/);
	});
});
