/**
 * Phase 31V — Snap/Flatpak/Apt Updates cards' "up to date" state renders `EmptyState`.
 *
 * Before this phase `SnapUpdatesCard`/`FlatpakUpdatesCard`/`AptUpdatesCard` fell back to a bare
 * `<p class="empty">…</p>` for their "nothing to update" state — the one place in a codebase
 * with a shared `EmptyState` component that didn't reach for it. This locks in that each card
 * now renders `EmptyState`'s own markup (an icon mark plus a `.title`/`.description` pair) with
 * the exact wording preserved (already covered by `tests/phase-6`'s own case-insensitive regex
 * matches on the description text), rather than a bare paragraph.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import SnapUpdatesCard from '../../src/lib/SnapUpdatesCard.svelte';
import FlatpakUpdatesCard from '../../src/lib/FlatpakUpdatesCard.svelte';
import AptUpdatesCard from '../../src/lib/AptUpdatesCard.svelte';
import type { RefreshSchedule } from '../../src/lib/types';

const SCHEDULE: RefreshSchedule = {
	timer: '00:00~24:00/4',
	last: 'today at 09:39',
	next: 'today at 16:41'
};

describe('Updates cards use EmptyState for "up to date", not a bare paragraph', () => {
	it('SnapUpdatesCard renders EmptyState markup', () => {
		const { container } = render(SnapUpdatesCard, {
			available: true,
			updates: [],
			schedule: SCHEDULE,
			loading: false,
			busy: false,
			onRequestRefresh: vi.fn()
		});

		expect(screen.getByText('Up to date')).toBeInTheDocument();
		expect(screen.getByText('Every snap is up to date.')).toBeInTheDocument();
		const empty = container.querySelector('.empty-state');
		expect(empty).toBeInTheDocument();
		expect(empty).toHaveClass('compact');
		// The old bare paragraph is gone from this branch — EmptyState renders the same wording
		// inside its own .description, not a standalone <p class="empty">.
		expect(container.querySelector('p.empty')).not.toBeInTheDocument();
	});

	it('FlatpakUpdatesCard renders EmptyState markup', () => {
		const { container } = render(FlatpakUpdatesCard, {
			available: true,
			updates: [],
			loading: false,
			busy: false,
			onRequestUpdateUser: vi.fn(),
			onRequestUpdateSystem: vi.fn()
		});

		expect(screen.getByText('Up to date')).toBeInTheDocument();
		expect(
			screen.getByText('Every Flatpak app and runtime is up to date.')
		).toBeInTheDocument();
		expect(container.querySelector('.empty-state')).toBeInTheDocument();
		expect(container.querySelector('p.empty')).not.toBeInTheDocument();
	});

	it('AptUpdatesCard renders EmptyState markup', () => {
		const { container } = render(AptUpdatesCard, {
			available: true,
			upgrades: [],
			loading: false,
			busy: false,
			onRequestUpgradeAll: vi.fn(),
			onRequestUpgradeSelected: vi.fn()
		});

		expect(screen.getByText('Up to date')).toBeInTheDocument();
		expect(
			screen.getByText('Every package apt knows about is up to date.')
		).toBeInTheDocument();
		expect(container.querySelector('.empty-state')).toBeInTheDocument();
		expect(container.querySelector('p.empty')).not.toBeInTheDocument();
	});
});
