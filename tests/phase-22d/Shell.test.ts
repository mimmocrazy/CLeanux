/**
 * Phase 22D — the shell: a pill in the rail, an accent on the page header.
 *
 * Phase 61B rewrote the two middle sections to the Spec Sheet shell: the pill became a
 * translucent marker that glides between rows (`tests/phase-61b/NavRail.test.ts` owns its
 * detail), and the header's tinted icon square and hairline head became the bare section glyph
 * beside the title. The rule this file states — the section colour marks where you are — is
 * kept, and widened in the open (see the last `describe`).
 *
 * Two changes and one rule change, and the rule change is the part worth being careful about.
 * 19A cut the per-section accent down to a single token read by a single component, because the
 * cascade it replaced had a heading, a toast icon and an onboarding step all tinted by whichever
 * tab you happened to be standing on. 22D widens the permission from one component to two.
 *
 * So the tests below say the rule out loud rather than just counting names: **the section colour
 * may mark where you are, and nothing else.** `NavRail` marks it in the navigation, `PageHeader`
 * marks it on the page, and every other component is still shut out — which is what
 * `tests/phase-19a/tokens.test.ts` enforces from the other direction, one name longer than it
 * was and no looser.
 *
 * Source-level assertions throughout, for the reason 19A and 19B both give at length: jsdom
 * resolves no cascade and has no layout engine, so a rendered test cannot tell a tinted pill
 * from a grey one. What it can tell is what the stylesheet says.
 */
import { render, screen } from '@testing-library/svelte';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import NavRail from '../../src/lib/NavRail.svelte';
import PageHeader from '../../src/lib/PageHeader.svelte';
import { SECTIONS, section } from '../../src/lib/sections';

const SRC = resolve(__dirname, '../../src');

function read(relative: string): string {
	return readFileSync(join(SRC, relative), 'utf8');
}

function styles(relative: string): string {
	return read(relative).match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
}

/** Declarations of one rule, comments stripped so a preamble cannot be read as a selector. */
function rule(relative: string, selector: string): string {
	const bare = styles(relative).replace(/\/\*[\s\S]*?\*\//g, '');
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return bare.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

const rail = styles('lib/NavRail.svelte');
const header = styles('lib/PageHeader.svelte');
const app = read('App.svelte');

// ------------------------------------------------------------------- one list, two consumers

describe('the seven sections are named once', () => {
	it('is the list the rail draws from', () => {
		render(NavRail, { tab: 'home', onSelect: () => {} });

		for (const entry of SECTIONS) {
			expect(screen.getByRole('button', { name: entry.label })).toBeInTheDocument();
		}
		expect(read('lib/NavRail.svelte')).toMatch(/\{#each SECTIONS as item, index \(item\.id\)\}/);
	});

	it('is the list the page header titles itself from', () => {
		// `TITLES` used to spell the same seven labels out in App.svelte, which is two places to
		// rename a tab and one place to forget.
		expect(app).not.toContain('const TITLES');
		expect(app).toMatch(/title=\{current\.label\}/);
	});

	it('answers for every tab, in navigation order', () => {
		expect(SECTIONS.map((entry) => entry.id)).toEqual([
			'home',
			'applications',
			'disk',
			'cleaner',
			'updates',
			'ports',
			'docker'
		]);
		expect(section('docker').label).toBe('Docker');
		expect(section('disk').icon).toBe(SECTIONS[2].icon);
	});
});

// ------------------------------------------------------------------------ the active marker

describe('the rail marks position with a translucent marker', () => {
	it('takes every row value from a scale — the 19B rule, unchanged', () => {
		const item = rule('lib/NavRail.svelte', '.rail-item');

		expect(item).toMatch(/border-radius:\s*var\(--radius-md\)/);
		expect(item).not.toMatch(/(?:padding|border-radius):[^;]*[\d.]+(px|rem|em)/);
	});

	it('washes the active row over the sheet, not with a coloured fill', () => {
		// A row in a colour of its own would be a button, and the one thing seven navigation
		// items must not look like is seven buttons. Phase 61B: alpha over the sheet rather than
		// a mix into surface-2, so the sheet's own surface reads through in both schemes.
		const marker = rule('lib/NavRail.svelte', '.marker');

		expect(marker).toMatch(/background:\s*color-mix\(in srgb, var\(--color-ink\) \d+%, transparent\)/);
	});

	it('has no edge tick beside it', () => {
		// Two markers for one state is one too many.
		expect(rail).not.toMatch(/::before/);
		expect(rail).not.toMatch(/border-left/);
	});

	it('still marks the active item to a screen reader, which never sees either', () => {
		render(NavRail, { tab: 'ports', onSelect: () => {} });

		expect(screen.getByRole('button', { name: 'Ports' })).toHaveAttribute('aria-current', 'page');
		expect(screen.getByRole('button', { name: 'Home' })).not.toHaveAttribute('aria-current');
	});

	it('keeps the global focus ring rather than letting the marker stand in for it', () => {
		// The marker says where you *are*, not where the keyboard is. Phase 61A made the ring one
		// global `:focus-visible` rule; the rail must not switch it off.
		expect(rail.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/outline:\s*(none|0)/);
	});
});

// -------------------------------------------------------------------------- the page header

describe('the page header is ink on the canvas', () => {
	it('never reaches for the retired accent tokens', () => {
		expect(header).not.toMatch(/--color-active|--color-accent|--gradient-brand/);
	});

	it('keeps the scrolled hairline neutral', () => {
		expect(rule('lib/PageHeader.svelte', '.page-header.scrolled')).toMatch(
			/border-bottom-color:\s*var\(--color-hairline\)/
		);
	});

	// Phase 64 dropped the section glyph beside the title: the rail already shows it, a hand's
	// width away, and the title is the one thing on this line that has to be read.
	it('names the page in its title and nowhere else', () => {
		const { container } = render(PageHeader, { props: { title: 'Home' } });

		expect(screen.getByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument();
		expect(container.querySelector('h1 svg, .titles svg')).toBeNull();
	});

	it('leaves the title in plain ink', () => {
		expect(rule('lib/PageHeader.svelte', 'h1')).toMatch(/color:\s*var\(--color-ink\)/);
	});
});

// --------------------------------------------------------------- colour is data, from both sides

describe('no section has a colour', () => {
	// Two readers became three in 23E and five in 61B. Phase 64 retires the token: hue says what
	// a number measures, so it cannot also say which page is open.
	it('is read nowhere under src', () => {
		const readers = readdirSync(join(SRC, 'lib'))
			.filter((name) => extname(name) === '.svelte')
			.filter((name) => /--color-section-theme|--tab-[a-z]/.test(styles(join('lib', name))));

		expect(readers).toEqual([]);
		expect(app).not.toMatch(/--color-section-theme|data-theme/);
	});
});
