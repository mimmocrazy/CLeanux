/**
 * Phase 64 — what a list sits on: the page itself.
 *
 * Phase 61D.2 put every list on a card and this phase took the cards away, so its two contract
 * files went with them. What still has to hold is here: no card comes back through the side door,
 * a sticky head is opaque and sticks under the header, and a selection's verb stays outside the
 * list it acts on.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_CSS, NIGHT, ROOT, stripComments } from '../phase-61a/tokenSheet';

const LIB = join(ROOT, 'src/lib');
const FILES = readdirSync(LIB).filter((name) => name.endsWith('.svelte'));

function load(name: string) {
	const raw = readFileSync(join(LIB, name), 'utf8');
	const style = stripComments(raw.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '');
	const markup = raw.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<script[\s\S]*?<\/script>/g, '');
	const rules = [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
	return { markup, style, rules };
}

/** The offset just past the `</div>` that closes the `<div` opening at `start`. */
function closingDiv(markup: string, start: number): number {
	let depth = 0;
	for (const m of markup.slice(start).matchAll(/<div\b|<\/div>/g)) {
		depth += m[0] === '</div>' ? -1 : 1;
		if (depth === 0) return start + (m.index ?? 0) + m[0].length;
	}
	throw new Error('unbalanced <div>');
}

describe('no cards', () => {
	it.each(FILES)('%s puts nothing on one', (name) => {
		const { markup, style } = load(name);
		expect(markup).not.toMatch(/class="[^"]*(?<![\w-])card(?![\w-])/);
		expect(style).not.toMatch(/var\(--(card-|shadow-card)/);
	});

	it('leaves neither the class nor its tokens in the stylesheet', () => {
		expect(APP_CSS).not.toMatch(/\.card\b/);
		expect([...NIGHT.keys()].filter((token) => /^--(card-|shadow-card)/.test(token))).toEqual([]);
	});
});

describe('sticky heads', () => {
	const heads = FILES.flatMap((name) =>
		load(name)
			.rules.filter((rule) => /position\s*:\s*sticky/.test(rule.body) && /^(th|\.headers)$/.test(rule.selector))
			.map((rule) => ({ name, ...rule }))
	);

	it('are the eight long lists', () => {
		expect(heads.map((head) => head.name.replace('.svelte', '')).sort()).toEqual(['AutostartList', 'DiskTree', 'InstalledView', 'ProcessList', 'SocketList', 'StackList', 'UnitsList', 'UpgradeList']);
	});

	it.each(heads)('$name: rows do not show through, and it stops under the header', ({ name, body }) => {
		expect(body).toMatch(/background(-color)?\s*:\s*var\(--color-canvas\)/);
		// In a titled list the title sticks at the top and the column names right under it.
		const top = ['SocketList.svelte', 'UnitsList.svelte'].includes(name) ? 'calc(var(--row-height) - var(--scroll-inset-top, 0px))' : 'calc(-1 * var(--scroll-inset-top, 0px))';
		expect(body).toContain(`top: ${top}`);
	});

	it('are checked in a real engine on every gallery shot, which fails when one stops sticking', () => {
		const harness = readFileSync(join(ROOT, 'tests/phase-61/visual/gallery.mjs'), 'utf8');
		expect(harness).toMatch(/closest\('\.bleed'\)/);
		expect(harness).toMatch(/browser\.execute\(stickyProblems\)/);
		expect(harness).toMatch(/stickyFailures\.length > 0[\s\S]*process\.exitCode = 1/);
	});
});

describe('the verb of a selection', () => {
	const owners = FILES.filter((name) => load(name).markup.includes('<ActionBar'));

	it.each(owners)('%s keeps it outside the list, so it can float over all of it', (name) => {
		const { markup } = load(name);
		const bars = [...markup.matchAll(/<ActionBar/g)].map((m) => m.index!);
		for (const open of markup.matchAll(/<div class="[^"]*\bbleed\b/g)) {
			const end = closingDiv(markup, open.index!);
			for (const bar of bars) expect(bar > open.index! && bar < end).toBe(false);
		}
	});

	it('is what its confirmation opens out of', () => {
		expect(load('ActionBar.svelte').markup).toMatch(/data-dialog-origin/);
	});
});

describe('small windows', () => {
	it('stack a container instead of cutting it off', () => {
		const { style } = load('ContainerRow.svelte');
		expect(style).toMatch(/@(media|container)[^{]*\(max-width/);
	});
});

describe('the panel that holds a screen', () => {
	it('is not promoted to its own compositor layer', () => {
		// WebKitGTK stopped painting the lower part of a promoted panel once its content had grown:
		// on the first visit to Running the list was there in the DOM and missing on screen. jsdom
		// cannot see paint, so the contract is on the rule; the real build is checked in SMOKE.md.
		const style = stripComments(readFileSync(join(ROOT, 'src/App.svelte'), 'utf8').match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '');
		expect(style).not.toBe('');
		expect(style).not.toMatch(/\.tab-panel[^{]*\{[^}]*(will-change|transform|translate)/);
	});
});
