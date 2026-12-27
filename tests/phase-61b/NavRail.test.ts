/**
 * Phase 61B — the rail, rewritten: seven flat rows on a floating sheet, a translucent active
 * marker and hover veil that glide between rows, live figures, and the machine's name.
 *
 * Behaviour is rendered (rows, names, `aria-current`, figures, the veil's state); geometry and
 * the WebKitGTK-specific bans are read from source, the idiom every layout test since Phase 21A
 * uses — jsdom resolves no cascade, custom properties or media queries.
 */
import { render, screen } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import NavRail from '../../src/lib/NavRail.svelte';
import { SECTIONS } from '../../src/lib/sections';

const SOURCE = readFileSync(join(process.cwd(), 'src/lib/NavRail.svelte'), 'utf8');
const STYLE = (SOURCE.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every top-level block whose selector list ends in `selector`, joined — `.veil` alone and
 *  `.marker,\n.veil` both count, the way the cascade would read them. */
function rule(selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return [...STYLE.matchAll(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'gm'))].map((m) => m[1]).join('\n');
}

/* Phase 61D.1: the rail foot gained one control that is not a section, the appearance switch;
   "rows" are the section buttons, and the test below pins that nothing else joined them. */
const rows = () =>
	screen.getAllByRole('button').filter((button) => button.classList.contains('rail-item') && !button.closest('.rail-foot'));

describe('seven flat rows', () => {
	it('draws one button per section, in the order sections.ts lists them, and nothing else', () => {
		render(NavRail, { tab: 'home', onSelect: vi.fn() });
		expect(rows().map((row) => row.getAttribute('aria-label'))).toEqual(SECTIONS.map((s) => s.label));
		// Phase 75: Settings stands apart from the seven, at the foot, beside the theme.
		const others = screen.getAllByRole('button').filter((button) => !rows().includes(button));
		expect(others.map((button) => button.getAttribute('aria-label'))).toEqual([
			'Settings',
			expect.stringMatching(/^Appearance: /),
		]);
	});

	it('has no sub-view rows: the tree is gone, the page tabs are the only way to a sub-view', () => {
		const { container } = render(NavRail, { tab: 'cleaner', onSelect: vi.fn() });
		expect(container.querySelector('.rail-child, .rail-children, [aria-expanded]')).toBeNull();
		expect(SOURCE).not.toMatch(/onSelectCleanerTab|applicationsTab|chevron/i);
	});

	it('marks exactly the current section with aria-current="page"', () => {
		render(NavRail, { tab: 'updates', onSelect: vi.fn() });
		const current = rows().filter((row) => row.getAttribute('aria-current') === 'page');
		expect(current.map((row) => row.getAttribute('aria-label'))).toEqual(['Updates']);
	});

	it('reports the section a click chose', async () => {
		const onSelect = vi.fn();
		render(NavRail, { tab: 'home', onSelect });
		await fireEvent.click(screen.getByRole('button', { name: 'Docker' }));
		expect(onSelect).toHaveBeenCalledWith('docker');
	});

	it('keeps the glyphs in ink: colour belongs to the data, not to the furniture', () => {
		render(NavRail, { tab: 'home', onSelect: vi.fn() });
		for (const row of rows()) expect(row.dataset.theme).toBeUndefined();
		expect(STYLE).not.toMatch(/--color-section-theme/);
	});

	it('keeps the brand a drag region, with the drawn logo and no picture file', () => {
		const { container } = render(NavRail, { tab: 'home', onSelect: vi.fn() });
		const brand = container.querySelector('.rail-brand');
		expect(brand?.hasAttribute('data-tauri-drag-region')).toBe(true);
		expect(brand?.querySelector('img, .tux-logo')).toBeNull();
	});
});

describe('live figures', () => {
	const figures = {
		cleaner: { value: '4.2 GB', label: '4.2 GB can be freed' },
		updates: { value: '27', label: '27 updates pending' }
	};

	it('shows a figure only where one was passed', () => {
		const { container } = render(NavRail, { tab: 'home', onSelect: vi.fn(), figures });
		expect([...container.querySelectorAll('.figure')].map((f) => f.textContent)).toEqual(['4.2 GB', '27']);
	});

	it('shows none at all when nothing was scanned — blank, never a zero', () => {
		const { container } = render(NavRail, { tab: 'home', onSelect: vi.fn() });
		expect(container.querySelectorAll('.figure')).toHaveLength(0);
	});

	it('describes the row with the figure but keeps its name stable', () => {
		render(NavRail, { tab: 'home', onSelect: vi.fn(), figures });
		const cleaner = screen.getByRole('button', { name: 'Cleaner' });
		expect(cleaner).toHaveAccessibleDescription('4.2 GB can be freed');
		expect(screen.getByRole('button', { name: 'Ports' })).not.toHaveAttribute('aria-describedby');
	});
});

describe('the logo and the name (Phase 64)', () => {
	it('stand together at the head, the logo hidden from assistive technology', () => {
		const { container } = render(NavRail, { tab: 'home', onSelect: vi.fn() });
		const brand = container.querySelector('.rail-brand') as HTMLElement;
		expect([...brand.children].map((child) => child.classList[0])).toEqual(['brand-mark', 'brand-name']);
		expect(brand.querySelector('.brand-mark')).toHaveAttribute('aria-hidden', 'true');
	});

	it('leave the foot to Settings and the appearance switch, with no line above it', () => {
		const { container } = render(NavRail, { tab: 'home', onSelect: vi.fn() });
		const foot = container.querySelector('.rail-foot') as HTMLElement;
		expect([...foot.children].map((child) => child.classList[0])).toEqual(['rail-item', 'appearance']);
		expect(STYLE.match(/\.rail-foot\s*\{([^}]*)\}/)?.[1]).not.toMatch(/border/);
	});
});

describe('marker and veil', () => {
	it('places the marker on the active row by index', () => {
		const { container } = render(NavRail, { tab: 'cleaner', onSelect: vi.fn() });
		const marker = container.querySelector<HTMLElement>('.marker');
		const index = SECTIONS.findIndex((s) => s.id === 'cleaner');
		expect(marker?.style.getPropertyValue('--at')).toBe(String(index));
		expect(marker?.getAttribute('aria-hidden')).toBe('true');
	});

	it('shows the veil on a hovered row that is not the active one, and hides it on leave', async () => {
		const { container } = render(NavRail, { tab: 'home', onSelect: vi.fn() });
		const veil = container.querySelector<HTMLElement>('.veil')!;
		expect(veil.classList.contains('shown')).toBe(false);

		await fireEvent.pointerEnter(screen.getByRole('button', { name: 'Ports' }));
		expect(veil.classList.contains('shown')).toBe(true);
		expect(veil.style.getPropertyValue('--at')).toBe(String(SECTIONS.findIndex((s) => s.id === 'ports')));

		await fireEvent.pointerLeave(container.querySelector('.rail-nav')!);
		expect(veil.classList.contains('shown')).toBe(false);
	});

	it('appears in place on the first row, and glides only from one row to the next', async () => {
		const { container } = render(NavRail, { tab: 'home', onSelect: vi.fn() });
		const veil = container.querySelector<HTMLElement>('.veil')!;
		await fireEvent.pointerEnter(screen.getByRole('button', { name: 'Ports' }));
		expect(veil.classList.contains('glide')).toBe(false);
		await fireEvent.pointerEnter(screen.getByRole('button', { name: 'Docker' }));
		expect(veil.classList.contains('glide')).toBe(true);
	});

	it('stacks no veil on the active row', async () => {
		const { container } = render(NavRail, { tab: 'home', onSelect: vi.fn() });
		await fireEvent.pointerEnter(screen.getByRole('button', { name: 'Home' }));
		expect(container.querySelector('.veil')?.classList.contains('shown')).toBe(false);
	});

	it('is translucent: alpha colour-mixes over the sheet, never a solid fill', () => {
		expect(rule('.marker')).toMatch(/background:\s*color-mix\(in srgb,[^;]*transparent\)/);
		expect(rule('.veil')).toMatch(/background:\s*color-mix\(in srgb,[^;]*transparent\)/);
	});

	it('moves by arithmetic on the fixed row height, never by measuring', () => {
		expect(STYLE).toMatch(/translateY\(calc\(var\(--at\)\s*\*\s*\(var\(--row\)\s*\+\s*var\(--row-gap\)\)\)\)/);
		expect(SOURCE).not.toMatch(/getBoundingClientRect|offsetTop/);
	});

	it('stands still under reduced motion', () => {
		const reduced = STYLE.slice(STYLE.indexOf('@media (prefers-reduced-motion: reduce)'));
		for (const part of ['.veil', '.rail-item', '.rail-icon']) expect(reduced).toContain(part);
		expect(reduced).toMatch(/transition:\s*none/);
		// Phase 64: the marker moves on a spring, so it is the script that has to stand still.
		expect(SOURCE).toMatch(/if \(reducedMotion\(\)\) place\.jump\(activeIndex\)/);
	});
});

describe('the floating sheet, without AI-slop and without WebKitGTK traps', () => {
	it('is its own object: radius, hairline and a raised shadow', () => {
		const rail = rule('.rail');
		expect(rail).toMatch(/border-radius:\s*var\(--radius-lg\)/);
		expect(rail).toMatch(/border:\s*1px solid var\(--color-hairline\)/);
		expect(rail).toMatch(/box-shadow:\s*var\(--shadow-raised\)/);
	});

	it('uses no backdrop-filter, which WebKitGTK paints as an opaque box', () => {
		expect(STYLE).not.toMatch(/backdrop-filter/);
	});

	it('has no glow, gradient, or side stripe on the active row', () => {
		expect(STYLE).not.toMatch(/gradient\(|drop-shadow|border-left|::before/);
	});

	it('keeps one label weight in every state, so a row never changes width', () => {
		expect(STYLE.match(/font-weight:\s*var\(--font-weight-[a-z]+\)/g)?.filter((w) => !/bold/.test(w))).toEqual([
			'font-weight: var(--font-weight-medium)'
		]);
	});

	it('sets figures in the UI face with tabular digits, not the mono face', () => {
		expect(rule('.figure')).toMatch(/font-variant-numeric:\s*tabular-nums/);
		expect(rule('.figure')).not.toMatch(/--font-data/);
	});
});

describe('collapsed below 62rem', () => {
	it('hangs a tooltip on each row while labels are hidden, and keeps aria-label either way', () => {
		const original = window.matchMedia;
		window.matchMedia = ((query: string) => ({
			matches: query.includes('62rem'),
			media: query,
			addEventListener() {},
			removeEventListener() {},
			addListener() {},
			removeListener() {},
			onchange: null,
			dispatchEvent: () => false
		})) as typeof window.matchMedia;
		try {
			render(NavRail, { tab: 'home', onSelect: vi.fn() });
			for (const row of rows()) {
				expect(row.getAttribute('title')).toBe(row.getAttribute('aria-label'));
			}
		} finally {
			window.matchMedia = original;
		}
	});
});
