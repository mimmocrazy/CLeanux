/**
 * Phase 13, Step 1 — floating nav rail: the tab-switching behavior is unchanged from
 * earlier phases, this only covers what's new (the logo) and re-confirms the
 * behavior survives the surface-styling rewrite.
 *
 * **Two assertions here changed in Phase 19B**, both because the markup they described was
 * replaced rather than because the behaviour moved:
 *
 * - The logo used to be the only thing naming the app, so `alt="CLeanux"` was right. 19B put
 *   a wordmark beside it, which made the alt text a duplicate announcement — the image is now
 *   decorative (`alt=""`) and the *brand block* is what this asserts.
 * - `aria-pressed` described these as toggle buttons. They are navigation, and the active one
 *   is now marked `aria-current="page"` — the attribute that means "this is the section you
 *   are looking at" rather than "this control is switched on".
 *
 * **A third change, in Phase 31Q**: the logo mark itself is gone. Comparing it beside the plain
 * "CLeanux" text read as cluttered, so the wordmark now carries the brand alone — the assertion
 * below drops its `<img>` checks accordingly.
 */
import { render, screen } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import { describe, expect, it, vi } from 'vitest';
import NavRail from '../../src/lib/NavRail.svelte';

// Phase 31 added the tree-nav sub-tab props. Nothing here exercises them — they exist so old
// call sites keep compiling against the real required shape, not to test tree behaviour, which
// lives in tests/phase-31/NavRailTree.test.ts.
const subTabProps = {
	applicationsTab: 'live' as const,
	onSelectApplicationsTab: () => {},
	cleanerTab: 'apps' as const,
	onSelectCleanerTab: () => {},
	updatesTab: 'apt' as const,
	onSelectUpdatesTab: () => {}
};

describe('NavRail', () => {
	it('shows the wordmark above the tab list', () => {
		const { container } = render(NavRail, {
			tab: 'applications',
			onSelect: () => {},
			...subTabProps
		});

		const brand = container.querySelector('.rail-brand');
		expect(brand).not.toBeNull();
		expect(brand).toHaveTextContent('CLeanux');

		// Phase 31Q dropped the logo mark that used to sit beside the wordmark: comparing it
		// beside the plain "CLeanux" text read as cluttered, so the wordmark now carries the
		// brand alone.
		expect(brand?.querySelector('img')).toBeNull();
	});

	it('renders every section and marks the active one', () => {
		render(NavRail, { tab: 'disk', onSelect: () => {}, ...subTabProps });

		// Anchored, not a bare substring match: Phase 31 gave Applications its own chevron,
		// accessibly named "Expand Applications" — an unanchored /Applications/ now matches
		// that button too, and the query stops being unique.
		expect(screen.getByRole('button', { name: /^Applications$/ })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /Disk usage/ })).toHaveAttribute(
			'aria-current',
			'page'
		);
		expect(screen.getByRole('button', { name: /^Applications$/ })).not.toHaveAttribute(
			'aria-current'
		);
	});

	it('reports the selected tab to its caller', async () => {
		const onSelect = vi.fn();
		render(NavRail, { tab: 'applications', onSelect, ...subTabProps });

		await fireEvent.click(screen.getByRole('button', { name: /Docker/ }));

		expect(onSelect).toHaveBeenCalledWith('docker');
	});
});
