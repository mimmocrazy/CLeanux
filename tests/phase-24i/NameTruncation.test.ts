/**
 * Phase 24I, item 5 — a long application name blew out the Applications table.
 *
 * The 24I fix was a calc() floor on the old CSS grid. Phase 61C rebuilt the list as a real
 * `<table>`, so the guarantee is now held by a different, simpler mechanism: a fixed table
 * layout (column widths come from the header, never from a cell's untruncated content) plus the
 * truncation trio on the name itself. jsdom performs no layout, so this pins the mechanism at
 * the source level, as 24I did.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src/lib');

function styleOf(file: string): string {
	const source = readFileSync(join(SRC, file), 'utf8');
	return source.slice(source.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');
}

function rule(style: string, selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return style.match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

describe('ProcessList.svelte — a long name truncates instead of widening the table', () => {
	const style = styleOf('ProcessList.svelte');

	it('lays the table out from its header, not from cell content', () => {
		expect(rule(style, '.list')).toMatch(/table-layout:\s*fixed/);
	});

	it('lets the name row shrink below its content width', () => {
		expect(rule(style, '.name')).toMatch(/min-width:\s*0/);
	});

	it('clips the name with an ellipsis on one line', () => {
		const name = rule(style, '.app-name');
		expect(name).toMatch(/min-width:\s*0/);
		expect(name).toMatch(/overflow:\s*hidden/);
		expect(name).toMatch(/text-overflow:\s*ellipsis/);
		expect(name).toMatch(/white-space:\s*nowrap/);
	});
});
