/**
 * Phase 23E made the inner tabs the third reader of a per-section accent colour. Phase 64 retired
 * that colour (hue now says what a number measures), and what is left here is the half of the rule
 * that outlives it: the underline and the active label are ink, and nothing in a table, badge or
 * status component changes colour with the page it is shown on.
 *
 * Source-level assertions throughout — jsdom resolves no CSS custom property.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const LIB = join(process.cwd(), 'src/lib');

function read(name: string): string {
	return readFileSync(join(LIB, name), 'utf8');
}

function styles(name: string): string {
	return read(name).match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
}

/** Declarations of one rule, comments stripped so a preamble cannot be read as a selector. */
function rule(name: string, selector: string): string {
	const bare = styles(name).replace(/\/\*[\s\S]*?\*\//g, '');
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return bare.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

// Phase 61B: the segmented control's tinted thumb became an underline (`.bar`), the mark a tab
// strip uses for "you are here".
describe('the underline is ink', () => {
	it('draws the bar in the text colour', () => {
		expect(rule('InnerTabs.svelte', '.bar')).toMatch(/background:\s*var\(--color-ink\)/);
	});
});

describe('the active label carries no colour of its own', () => {
	it('leaves the active tab on plain ink', () => {
		const active = styles('InnerTabs.svelte').match(/\.tab:hover,\s*\.tab\.active\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(active).toMatch(/color:\s*var\(--color-ink\)\s*;?\s*$/);
		expect(active).not.toContain('--color-section-theme');
	});
});

describe('nothing changes colour with the page it is on', () => {
	const components = readdirSync(LIB)
		.filter((name) => extname(name) === '.svelte')
		.map((name) => [name, read(name)] as const);

	const TABLES_BADGES_AND_STATUS = [
		'Badge.svelte',
		'SocketList.svelte',
		'ProcessList.svelte',
		'ContainerRow.svelte',
		'DiskTree.svelte',
		'FilesystemBars.svelte'
	];

	it.each(TABLES_BADGES_AND_STATUS)('%s does not read the section colour', (name) => {
		const source = components.find(([fileName]) => fileName === name)?.[1];
		expect(source, `${name} not found under src/lib`).toBeDefined();
		expect(source).not.toContain('--color-section-theme');
	});

	it('is read by no component at all', () => {
		const readers = components.filter(([, source]) => source.includes('--color-section-theme')).map(([name]) => name);
		expect(readers).toEqual([]);
	});
});
