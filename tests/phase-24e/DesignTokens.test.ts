/**
 * Phase 24E — the design-system catch-up half of this phase's brief.
 *
 * `ContainerRow.svelte`, `LogDrawer.svelte` and `StackList.svelte` predate the `--color-*`/
 * `--space-*`/`--radius-*`/`--font-data` conventions the rest of the shell adopted from Phase
 * 19A onward. A rendered test cannot see a CSS custom property jsdom never resolves, so — same
 * approach as `tests/phase-19d/tables.test.ts` — these read the stylesheet source directly.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const LIB = join(process.cwd(), 'src/lib');

function source(name: string): string {
	return readFileSync(join(LIB, name), 'utf8');
}

/** Every `.svelte` file directly under `src/lib`, for sweeps that should cover the whole tree. */
function allSvelteFiles(): string[] {
	return readdirSync(LIB).filter((name) => name.endsWith('.svelte'));
}

/** Just the stylesheet, so prose in a doc comment is never mistaken for a declaration. */
function styles(name: string): string {
	return source(name).match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
}

const MODERNISED = ['ContainerRow.svelte', 'LogDrawer.svelte', 'StackList.svelte'];

describe('the 24E design-token catch-up', () => {
	it.each(MODERNISED)('%s no longer carries the legacy --text-muted alias', (name) => {
		expect(styles(name)).not.toContain('var(--text-muted)');
	});

	it.each(MODERNISED)('%s no longer carries the legacy --border alias', (name) => {
		expect(styles(name)).not.toContain('var(--border)');
	});

	it.each(MODERNISED)('%s no longer carries the legacy --danger alias', (name) => {
		expect(styles(name)).not.toContain('var(--danger)');
	});

	it('LogDrawer draws its log text in the shared data face, not a raw font stack', () => {
		const viewport = styles('LogDrawer.svelte').match(/\.viewport\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(viewport).toContain('var(--font-data)');
		expect(viewport).not.toContain('ui-monospace');
	});

	it('ContainerRow no longer hardcodes a button radius the token scale already covers', () => {
		expect(styles('ContainerRow.svelte')).not.toContain('border-radius: 6px');
	});

	it('LogDrawer no longer hardcodes the radius its dialog-adjacent surfaces already share', () => {
		expect(styles('LogDrawer.svelte')).not.toContain('border-radius: 8px');
	});
});

/**
 * Phase 34 — the same "raw monospace stack" check LogDrawer got above, generalised to the whole
 * of `src/lib`: item 7 of the Master Audit Report's roadmap found five more components still
 * bypassing `--font-data` with the literal browser default. Scanning every file, rather than
 * naming each offender, is what keeps the next one from slipping back in unnoticed.
 */
describe('no component bypasses --font-data with a raw monospace stack', () => {
	it.each(allSvelteFiles())('%s does not hardcode ui-monospace, monospace', (name) => {
		expect(styles(name)).not.toContain('ui-monospace, monospace');
	});
});
