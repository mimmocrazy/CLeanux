/**
 * Phase 61B — sub-views as underline tabs.
 *
 * Since the rail lost its tree these tabs are the only way to a sub-view, so they are held to
 * the ARIA tabs pattern (Phase 31D's keyboard contract, unchanged) and to two new behaviours:
 * a figure beside a label, and the "not on this system" disclosure for views this machine
 * cannot have. `tests/phase-39d/InnerTabsOverflow.test.ts` owns the scroll strip.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import InnerTabs from '../../src/lib/InnerTabs.svelte';

const source = readFileSync(join(process.cwd(), 'src/lib/InnerTabs.svelte'), 'utf8');
const style = (source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');

const TABS = [
	{ id: 'apt', label: 'Apt', count: '27' },
	{ id: 'snap', label: 'Snap' },
	{ id: 'flatpak', label: 'Flatpak', count: '3' }
];
const ABSENT = [
	{ id: 'dnf', label: 'Dnf' },
	{ id: 'pacman', label: 'Pacman' }
];

describe('tabs and figures', () => {
	it('renders one tab per view inside a tablist, the active one selected and focusable', () => {
		render(InnerTabs, { tabs: TABS, active: 'snap', onSelect: () => {} });

		expect(screen.getByRole('tablist')).toBeInTheDocument();
		const tabs = screen.getAllByRole('tab');
		expect(tabs).toHaveLength(3);
		expect(screen.getByRole('tab', { name: 'Snap' })).toHaveAttribute('aria-selected', 'true');
		expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
	});

	it('sets a figure beside the label, and none where no figure was passed', () => {
		const { container } = render(InnerTabs, { tabs: TABS, active: 'apt', onSelect: () => {} });

		expect([...container.querySelectorAll('.count')].map((count) => count.textContent)).toEqual(['27', '3']);
		expect(screen.getByRole('tab', { name: /Snap/ }).querySelector('.count')).toBeNull();
	});

	it('lets the figure describe the tab, never rename it', () => {
		render(InnerTabs, {
			tabs: [{ id: 'apt', label: 'Apt', count: '27', countLabel: '27 updates' }],
			active: 'apt',
			onSelect: () => {}
		});

		const tab = screen.getByRole('tab', { name: 'Apt' });
		expect(tab).toHaveAccessibleDescription('27 updates');
		expect(tab.querySelector('.count')).toHaveAttribute('aria-hidden', 'true');
	});

	it('reports the tab a click chose', async () => {
		const onSelect = vi.fn();
		render(InnerTabs, { tabs: TABS, active: 'apt', onSelect });

		await fireEvent.click(screen.getByRole('tab', { name: /Flatpak/ }));
		expect(onSelect).toHaveBeenCalledWith('flatpak');
	});
});

describe('keyboard', () => {
	it.each([
		['ArrowRight', 'snap'],
		['ArrowLeft', 'flatpak'],
		['Home', 'apt'],
		['End', 'flatpak']
	])('%s from the first tab selects %s', async (key, expected) => {
		const onSelect = vi.fn();
		render(InnerTabs, { tabs: TABS, active: 'apt', onSelect });

		await fireEvent.keyDown(screen.getByRole('tab', { name: /Apt/ }), { key });
		expect(onSelect).toHaveBeenCalledWith(expected);
	});
});

describe('not on this system', () => {
	it('folds views this machine cannot have behind one disclosure, out of the tab row', () => {
		render(InnerTabs, { tabs: TABS, active: 'apt', onSelect: () => {}, unavailable: ABSENT });

		expect(screen.getAllByRole('tab')).toHaveLength(3);
		const trigger = screen.getByRole('button', { name: /2 not on this system/ });
		expect(trigger).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByRole('button', { name: 'Dnf' })).toBeNull();
	});

	it('opens to list them, and choosing one closes the menu and selects it', async () => {
		const onSelect = vi.fn();
		render(InnerTabs, { tabs: TABS, active: 'apt', onSelect, unavailable: ABSENT });

		const trigger = screen.getByRole('button', { name: /2 not on this system/ });
		await fireEvent.click(trigger);
		expect(trigger).toHaveAttribute('aria-expanded', 'true');

		await fireEvent.click(screen.getByRole('button', { name: 'Pacman' }));
		expect(onSelect).toHaveBeenCalledWith('pacman');
		expect(screen.queryByRole('button', { name: 'Pacman' })).toBeNull();
	});

	it('lets a folded view that is selected join the row while you are on it', () => {
		render(InnerTabs, { tabs: TABS, active: 'dnf', onSelect: () => {}, unavailable: ABSENT });

		expect(screen.getByRole('tab', { name: 'Dnf' })).toHaveAttribute('aria-selected', 'true');
		expect(screen.getByRole('button', { name: /1 not on this system/ })).toBeInTheDocument();
	});

	it('names the list it controls while open, and moves focus into it', async () => {
		render(InnerTabs, { tabs: TABS, active: 'apt', onSelect: () => {}, unavailable: ABSENT });

		const trigger = screen.getByRole('button', { name: /2 not on this system/ });
		expect(trigger).not.toHaveAttribute('aria-controls');
		await fireEvent.click(trigger);

		const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
		expect(list).toHaveClass('more-list');
		expect(screen.getByRole('button', { name: 'Dnf' })).toHaveFocus();
	});

	it('closes on Escape, handing focus back to the trigger', async () => {
		render(InnerTabs, { tabs: TABS, active: 'apt', onSelect: () => {}, unavailable: ABSENT });

		const trigger = screen.getByRole('button', { name: /2 not on this system/ });
		await fireEvent.click(trigger);
		await fireEvent.keyDown(screen.getByRole('button', { name: 'Dnf' }), { key: 'Escape' });

		expect(trigger).toHaveAttribute('aria-expanded', 'false');
		expect(trigger).toHaveFocus();
	});

	it('closes on a press anywhere else, and stays open for a press inside', async () => {
		render(InnerTabs, { tabs: TABS, active: 'apt', onSelect: () => {}, unavailable: ABSENT });

		const trigger = screen.getByRole('button', { name: /2 not on this system/ });
		await fireEvent.click(trigger);
		await fireEvent.pointerDown(screen.getByRole('button', { name: 'Dnf' }));
		expect(trigger).toHaveAttribute('aria-expanded', 'true');

		await fireEvent.pointerDown(document.body);
		expect(trigger).toHaveAttribute('aria-expanded', 'false');
	});

	it('draws no disclosure when every view is present', () => {
		render(InnerTabs, { tabs: TABS, active: 'apt', onSelect: () => {} });

		expect(screen.queryByRole('button', { name: /not on this system/ })).toBeNull();
	});

	it('drops the menu over the page, layered above the content', () => {
		const list = style.match(/\.more-list\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(list).toMatch(/position:\s*absolute/);
		expect(list).toMatch(/z-index:\s*var\(--z-menu\)/);
	});
});

describe('the mark', () => {
	it('is an underline in ink, not a pill or a filled tab', () => {
		const bar = style.match(/\.bar\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(bar).toMatch(/height:\s*2px/);
		expect(bar).toMatch(/background:\s*var\(--color-ink\)/);
		expect(style).not.toMatch(/\.tab\.active\s*\{[^}]*background/);
	});

	it('keeps one label weight in every state, so choosing a tab never nudges its neighbours', () => {
		expect(style).not.toMatch(/\.tab(?::hover|\.active)[^{]*\{[^}]*font-weight/);
	});
});
