/**
 * Phase 19B — the rail stops floating.
 *
 * Phase 13 built it as a bubble hovering inside the window: a 15px inset on three sides,
 * 16px corners, a 32px drop shadow, and its items centred so the navigation drifted
 * vertically with the window height. This suite stopped any of that coming back — Phase 31P
 * later brings the margin and the corner radius back deliberately (see the first `describe`
 * below), and Phase 61B a short raised shadow (`--shadow-raised`, not Phase 13's 32px drop);
 * the centred items stay exactly as banned as they were here.
 *
 * Phase 61B rewrote this file's geometry to the Spec Sheet rail — flat rows, a translucent
 * marker instead of a surface-2 pill, no tree. Its behaviour assertions (aria-current, the brand
 * block, the two-column shell) are unchanged. `tests/phase-61b/NavRail.test.ts` owns the rest.
 *
 * Most assertions read the component source rather than computed styles, for the reason
 * `tests/phase-19a/tokens.test.ts` explains at length: jsdom resolves no cascade, so a
 * rendered test cannot tell a rail with `border-radius: 16px` from one without. What it can
 * tell is what the stylesheet says, and the stylesheet is where these regressions live.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import NavRail from '../../src/lib/NavRail.svelte';

const source = readFileSync(resolve(__dirname, '../../src/lib/NavRail.svelte'), 'utf-8');
const styleBlock = source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
/** Selector-level matching has to ignore comments, or a rule's preamble becomes its name. */
const bareStyle = styleBlock.replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) =>
	styleBlock.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

const titlebar = readFileSync(resolve(__dirname, '../../src/lib/Titlebar.svelte'), 'utf-8');
const app = readFileSync(resolve(__dirname, '../../src/App.svelte'), 'utf-8');

describe('the rail is a floating island again (Phase 31P), not flush to the window edge', () => {
	const railRule = rule('.rail');

	it('has an inset top and rounded corners, and only the short raised shadow', () => {
		// The perimeter's history: 31P's 0.6rem, Phase 39B's `--space-6`, Phase 39E's
		// `--shell-gutter` on `.app-shell`, and Phase 61B's on `.app-shell-clip` — so the clip no
		// longer cuts the rail's shadow. The rail declares only its top (`.rail-brand` is a drag
		// region). `tests/phase-39e/ShellPerimeter.test.ts` owns the perimeter itself.
		expect(railRule).toMatch(/margin-top:\s*var\(--shell-gutter\)/);
		expect(railRule).toMatch(/border-radius:\s*var\(--radius-lg\)/);
		// Phase 61B: the island reads as an object, so it carries the raised token — and that is
		// the only shadow in the component, never a literal drop shadow like Phase 13's.
		expect(styleBlock.match(/box-shadow:[^;]*/g)?.filter((s) => !/inset/.test(s))).toEqual([
			'box-shadow: var(--shadow-raised)'
		]);
	});

	it('takes its material from the shared .surface recipe: surface-1 with a full hairline border', () => {
		expect(railRule).toMatch(/border:\s*1px solid var\(--color-hairline\)/);
		expect(railRule).not.toMatch(/border-right:/);
		expect(railRule).toMatch(/background:\s*var\(--color-surface-1\)/);
	});

	it('has no explicit height — the flex container stretches it to fit around its own margin', () => {
		expect(railRule).not.toMatch(/height:\s*100%/);
	});

	// Phase 61B: one width token for both the rail and anything that must line up with it. 15rem
	// leaves room for a live figure at the end of a row; still nowhere near a mostly-empty pill.
	it('takes its width from the --rail-width token', () => {
		expect(railRule).toMatch(/width:\s*var\(--rail-width\)/);
	});

	it('top-aligns its items so navigation does not drift with the window height', () => {
		expect(railRule).toMatch(/flex-direction:\s*column/);
		expect(bareStyle).not.toMatch(/justify-content:\s*center[^}]*\}[^{]*\.rail-nav/);
		expect(rule('.rail-nav')).not.toMatch(/justify-content|margin:\s*auto/);
	});
});

describe('the brand block', () => {
	it('renders the wordmark in the rail, not in the titlebar', () => {
		const { container } = render(NavRail, { tab: 'home', onSelect: () => {} });

		const brand = container.querySelector('.rail-brand');
		expect(brand).toHaveTextContent('CLeanux');
		// Phase 31Q dropped the logo mark that used to sit beside the wordmark.
		expect(brand?.querySelector('img')).toBeNull();

		// The titlebar used to say it too. Saying it twice is what made it look provisional.
		expect(titlebar).not.toMatch(/app-title/);
		expect(titlebar).not.toMatch(/>CLeanux</);
	});

	it('is a drag region, since the rail now owns the top-left corner', () => {
		const { container } = render(NavRail, { tab: 'home', onSelect: () => {} });

		expect(container.querySelector('.rail-brand')).toHaveAttribute('data-tauri-drag-region');
	});

	it('takes its room from the spacing scale, at the head of its own island', () => {
		// Phase 61B sized the brand to share one line with the page title. Phase 64 gave that line
		// to the title and the window controls, which sit in the same column; the wordmark now
		// answers to the list under it. Still never a literal 3rem.
		const brand = rule('.rail-brand');
		expect(brand).toMatch(/padding:\s*var\(--space-\d\) var\(--space-\d\) var\(--space-\d\)/);
		expect(brand).not.toMatch(/[\d.]+(px|rem|em)/);
	});
});

describe('nav items', () => {
	it('marks the current section with aria-current, not aria-pressed', () => {
		render(NavRail, { tab: 'ports', onSelect: () => {} });

		expect(screen.getByRole('button', { name: 'Ports' })).toHaveAttribute('aria-current', 'page');
		expect(screen.getByRole('button', { name: 'Ports' })).not.toHaveAttribute('aria-pressed');
	});

	it('leaves every other section unmarked', () => {
		render(NavRail, { tab: 'ports', onSelect: () => {} });

		for (const name of ['Home', 'Applications', 'Disk usage', 'Cleaner', 'Updates', 'Docker']) {
			expect(screen.getByRole('button', { name })).not.toHaveAttribute('aria-current');
		}
	});

	it('renders icons at 16px and stroke 1.75, the shell-wide icon recipe', () => {
		expect(source).toMatch(/size=\{16\}\s+strokeWidth=\{1\.75\}/);
	});

	// Phase 61D.1: the body size, not the small step — the developer found the rail much smaller
	// than the text it sits beside.
	it('sets labels at the body size, medium weight', () => {
		const item = rule('.rail-item');
		expect(item).toMatch(/font-size:\s*var\(--text-base\)/);
		expect(item).toMatch(/font-weight:\s*var\(--font-weight-medium\)/);
	});

	// The rule this test exists for is unchanged since Phase 22D: every value comes from a scale.
	it('uses the radius and spacing scales rather than literals', () => {
		const item = rule('.rail-item');
		expect(item).toMatch(/border-radius:\s*var\(--radius-md\)/);
		expect(item).toMatch(/padding:\s*0 var\(--space-3\)/);
		expect(item).toMatch(/gap:\s*var\(--space-3\)/);
		expect(item).not.toMatch(/padding:[^;]*[\d.]+(px|rem|em)/);
	});

	// Phase 61B: the surface-2 pill became a translucent marker that glides between rows; the
	// claim 22D made survives — the active row is never a coloured fill, so the rail never reads
	// as seven buttons — and the label stays plain ink. Phase 64: the tint is ink as well.
	it('washes the active row translucently, and keeps the label crisp ink', () => {
		expect(rule('.marker')).toMatch(/background:\s*color-mix\(in srgb, var\(--color-ink\) \d+%, transparent\)/);
		expect(styleBlock).toMatch(/\.rail-item:hover,\s*\.rail-item\.active\s*\{\s*color:\s*var\(--color-ink\)/);
	});

	// Phase 61A moved the focus ring to one global `:focus-visible` rule in app.css; the rail must
	// not opt out of it.
	it('keeps the global focus ring', () => {
		expect(bareStyle).not.toMatch(/outline:\s*(none|0)/);
	});
});

describe('the rail carries no colour', () => {
	it('draws marker, glyphs and labels in ink', () => {
		expect(bareStyle).not.toMatch(/--color-section-theme|--tab-|--metric-/);
	});

	it('marks position with one marker and not with a second beside it', () => {
		expect(bareStyle).not.toMatch(/::before/);
		expect(styleBlock).not.toMatch(/filter:|text-shadow/);
	});
});

describe('the shell is two columns', () => {
	it('puts the rail beside the content column, with the titlebar inside it', () => {
		// Phase 40 round 4: `.app-shell-clip` sits between `.app-shell` and its two columns now —
		// see `tests/phase-39b/RailAlignment.test.ts` for why.
		expect(app).toMatch(
			/<div class="app-shell">[\s\S]*?<div class="app-shell-clip"[^>]*>\s*<NavRail/
		);
		expect(app).toMatch(/<div class="content-column">\s*<Titlebar \/>/);
	});

	it('drops the 60rem centred column for full-bleed content', () => {
		const main = app.match(/\bmain\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(main).not.toMatch(/max-width/);
		expect(main).not.toMatch(/margin:\s*0 auto/);
	});
});
