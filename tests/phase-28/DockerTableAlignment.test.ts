/**
 * Phase 28 — the Docker table's one alignment bug, and its bare dashes.
 *
 * `tests/phase-21b/TableAlignment.test.ts` established that a table's legend and its rows must
 * share one `grid-template-columns` — the mechanism that keeps a column from drifting out of
 * alignment with its own name. What that mechanism cannot catch is a *cell* refusing to shrink:
 * a grid or flex item with no `min-width: 0` keeps its content's full intrinsic width no matter
 * what the track around it asks for, which forces the track wider than `--container-row-columns`
 * declared and drags every column after it out of alignment with the header row above it.
 *
 * `.ports` was the one cell in this app's four tables missing that declaration — every sibling
 * column (`.identity`, `.state`, `.address`, `.process`, `.metric`) already carries it. A
 * container publishing several ports, or one bound to a long host address, was the one row able
 * to push State/Age/CPU/Memory/Actions out of line with the legend.
 *
 * Alongside it: two cells (`.cpu`, `.memory`) that rendered a dash in full-strength ink with no
 * `title` at all whenever `sample` itself was `null` — the case every non-running container hits,
 * and the one tick before a fresh stream's first frame for a running one. `explainUnmeasured()`
 * already exists to answer "why is this missing"; it was only ever reached when a sample existed
 * to carry the reason. See `tests/phase-9/ContainerList.test.ts` for the rendered half of that fix.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const LIB = join(process.cwd(), 'src/lib');

function source(name: string): string {
	return readFileSync(join(LIB, name), 'utf8');
}

function styles(name: string): string {
	return source(name).match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
}

/** The declaration block for one selector, matched exactly at the start of a line. */
function rule(name: string, selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return styles(name).match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

describe('ContainerRow: the Ports cell contains its own overflow', () => {
	it('gives .ports the same min-width: 0 every other data cell in the table already has', () => {
		expect(rule('ContainerRow.svelte', '.ports')).toContain('min-width: 0');
	});

	it('truncates one binding instead of letting it stretch the row or wrap it taller', () => {
		const port = rule('ContainerRow.svelte', '.port');
		expect(port).toContain('overflow: hidden');
		expect(port).toContain('text-overflow: ellipsis');
		expect(port).toContain('white-space: nowrap');
	});

	it('every other data cell in this table already contains its overflow this way', () => {
		// The regression this guards: .ports was the one column that did not.
		for (const selector of ['.identity', '.state']) {
			expect(rule('ContainerRow.svelte', selector)).toContain('min-width: 0');
		}
	});
});

describe('ContainerRow: a dash reads as absence, not as data', () => {
	it('gives the "no ports published" dash the same quiet treatment as "not published"', () => {
		// Phase 64: quiet by tone. The italic went with the last of the interface's italics.
		const rules = rule('ContainerRow.svelte', '.port.unpublished,\n\t.ports.none');
		expect(rules).toContain('color: var(--color-ink-faint)');
	});

	it('mutes CPU and Memory only when they are a dash, so a dash is not full-strength ink', () => {
		const shared = rule('ContainerRow.svelte', '.cpu,\n\t.memory');
		expect(rule('ContainerRow.svelte', '.unmeasured')).toContain('color: var(--color-ink-faint)');
		// The alignment rule from phase-21b must survive this change untouched.
		expect(shared).toContain('text-align: right');
		expect(shared).toContain('font-variant-numeric: tabular-nums');
		// Phase 61D: the UI face's tabular numerals, not mono.
		expect(shared).not.toContain('font-family: var(--font-data)');
	});
});
