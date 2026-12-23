/**
 * Phase 14 — the nav rail gained a Home tab, first in the list, for the new landing
 * dashboard. The tab-switching behavior itself is already covered by phase-13's suite;
 * this only asserts the new entry's presence, position and icon.
 */
import { render, screen } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import { describe, expect, it, vi } from 'vitest';
import NavRail from '../../src/lib/NavRail.svelte';

// Phase 31 added the tree-nav sub-tab props; see tests/phase-31/NavRailTree.test.ts for what
// exercises them. Here they only need to exist so the component's real required shape compiles.
const subTabProps = {
	applicationsTab: 'live' as const,
	onSelectApplicationsTab: () => {},
	cleanerTab: 'apps' as const,
	onSelectCleanerTab: () => {},
	updatesTab: 'apt' as const,
	onSelectUpdatesTab: () => {}
};

describe('NavRail (Phase 14)', () => {
	it('lists Home first, ahead of Applications', () => {
		render(NavRail, { tab: 'home', onSelect: () => {}, ...subTabProps });

		const buttons = screen.getAllByRole('button').filter((b) => b.className.includes('rail-item'));
		expect(buttons[0]).toHaveAccessibleName('Home');
		expect(buttons[1]).toHaveAccessibleName('Applications');
	});

	// `aria-pressed` until Phase 19B; see tests/phase-13/NavRail.test.ts for why it is
	// `aria-current` now.
	it('marks Home active when it is the current tab', () => {
		render(NavRail, { tab: 'home', onSelect: () => {}, ...subTabProps });

		expect(screen.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
	});

	it('reports Home to its caller when clicked', async () => {
		const onSelect = vi.fn();
		render(NavRail, { tab: 'applications', onSelect, ...subTabProps });

		await fireEvent.click(screen.getByRole('button', { name: 'Home' }));

		expect(onSelect).toHaveBeenCalledWith('home');
	});
});
