/**
 * Phase 24H — the Applications table's ambient row-hover wash (Phase 24F), extended to the
 * three other lists with interactive rows: Docker (`ContainerRow.svelte`), Ports
 * (`SocketList.svelte`) and Disk (`DiskTree.svelte`).
 *
 * Same guarantee `tests/phase-24f/RowHoverTint.test.ts` already pins for `ProcessList.svelte`:
 * each hover wash reads its own independent, component-local token — never the guarded
 * `--color-section-theme` variable `tests/phase-17c/accent-cascade-audit.test.ts` keeps to
 * NavRail/PageHeader only. Reusing a section's hex value is not the same as reading its
 * variable, and this file is the component-local half of that guarantee for the three lists
 * this phase touches.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');

function styleOf(file: string): string {
	const source = readFileSync(join(SRC, 'lib', file), 'utf8');
	return source.slice(source.indexOf('<style>'));
}

function rule(style: string, selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return style.match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

// Phase 61D: Ports and Disk joined Running's grammar, whose hover is a neutral ink wash rather
// than a section tint — so SocketList and DiskTree left CASES. The guard half still holds.
// ContainerRow followed when Docker was rebuilt, which emptied CASES, so it went too.
// Phase 64: the wash is a token, and a row also answers to the pointer over its piece of the picture.
describe.each([
	['SocketList.svelte', '.row:hover,\n\t.row.hot'],
	['DiskTree.svelte', '.row:hover,\n\t.row.hot'],
	['ContainerRow.svelte', '.row:hover,\n\t.row.hot']
])('%s row hover (Phase 61D)', (file, selector) => {
	const style = styleOf(file);

	it('washes the row in a quiet ink tint, the same as Running', () => {
		expect(rule(style, selector)).toContain('var(--color-row-wash)');
	});

	it('never references --color-section-theme anywhere in this file', () => {
		expect(readFileSync(join(SRC, 'lib', file), 'utf8')).not.toContain('--color-section-theme');
	});
});
