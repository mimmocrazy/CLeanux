/**
 * Phase 49 — the pacman card.
 *
 * Unlike `DnfUpdatesCard`, this card has no "Upgrade selected" at all: there is no
 * `UpgradePacmanPackages { names }` action, since upgrading a subset of packages against a
 * freshly-synced database is Arch's own documented "partial upgrade" hazard, so only
 * "Upgrade all" exists. `from_version` is populated for real here (unlike dnf's always-blank
 * field), since `pacman -Qu` reports the installed version directly. The
 * partial-upgrade warning sits beside "Refresh index…" since the Phase 64 follow-up and is
 * pinned in `tests/phase-64/updates.test.ts`. This file keeps the up-to-date/scan-failed/not-installed distinctions `DnfUpdatesCard`
 * already established the pattern for.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import PacmanUpdatesCard from '../../src/lib/PacmanUpdatesCard.svelte';
import type { Upgrade } from '../../src/lib/types';

const FIREFOX: Upgrade = {
	name: 'firefox',
	architecture: '',
	from_version: '121.0-1',
	to_version: '122.0-1',
	origin: '',
	security: false,
	status: 'ready'
};

const GLIBC: Upgrade = {
	name: 'glibc',
	architecture: '',
	from_version: '2.38-6',
	to_version: '2.38-7',
	origin: '',
	security: false,
	status: 'ready'
};

function mount(upgrades: Upgrade[] | null, overrides: Record<string, unknown> = {}) {
	const props = {
		available: true,
		upgrades,
		loading: false,
		busy: false,
		onRequestUpgradeAll: vi.fn(),
		...overrides
	};
	render(PacmanUpdatesCard, props);
	return props;
}

describe('PacmanUpdatesCard', () => {
	it('lists every upgrade pacman reported, with the real installed version', () => {
		mount([FIREFOX, GLIBC]);

		expect(screen.getByText('firefox')).toBeInTheDocument();
		expect(screen.getByText('121.0-1')).toBeInTheDocument();
		expect(screen.getByText('122.0-1')).toBeInTheDocument();
		expect(screen.getByText('glibc')).toBeInTheDocument();
	});

	it('distinguishes "nothing scanned" from "everything up to date"', () => {
		const { unmount } = render(PacmanUpdatesCard, {
			available: true,
			upgrades: null,
			loading: false,
			busy: false,
			onRequestUpgradeAll: vi.fn()
		});
		expect(screen.getByText(/nothing scanned yet/i)).toBeInTheDocument();
		unmount();

		mount([]);
		expect(screen.getByText('Up to date')).toBeInTheDocument();
		expect(
			screen.getByText(/every package pacman knows about is up to date/i)
		).toBeInTheDocument();
	});

	it('says "asking pacman" while a scan is in flight, not "nothing scanned yet"', () => {
		mount(null, { loading: true });

		expect(screen.getByText(/asking pacman/i)).toBeInTheDocument();
		expect(screen.queryByText(/nothing scanned yet/i)).not.toBeInTheDocument();
	});

	it('shows the scan failure, not a false "up to date", when the scan errored', () => {
		mount([], { error: 'pacman -Qu failed: could not read the sync database' });

		expect(screen.getByText(/the pacman scan failed/i)).toBeInTheDocument();
		expect(
			screen.getByText(/could not read the sync database/i)
		).toBeInTheDocument();
		expect(screen.queryByText(/up to date/i)).not.toBeInTheDocument();
	});

	it('says pacman is missing rather than showing an empty list', () => {
		mount([], { available: false });

		expect(screen.getByText(/pacman is not installed/i)).toBeInTheDocument();
	});

	it('offers no "Upgrade selected" control at all', () => {
		mount([FIREFOX, GLIBC]);

		expect(screen.queryByRole('button', { name: /upgrade selected/i })).not.toBeInTheDocument();
		expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
	});

	it('calls onRequestUpgradeAll with no arguments and applies nothing itself', async () => {
		const props = mount([FIREFOX]);

		screen.getByRole('button', { name: 'Upgrade all…' }).click();

		expect(props.onRequestUpgradeAll).toHaveBeenCalledOnce();
	});

	it('offers no "Upgrade all" when the list is empty, so the button cannot do nothing', () => {
		mount([]);

		expect(screen.queryByRole('button', { name: 'Upgrade all…' })).not.toBeInTheDocument();
	});

	it('disables "Upgrade all" while a privileged action is already in flight', () => {
		mount([FIREFOX], { busy: true });

		expect(screen.getByRole('button', { name: 'Upgrade all…' })).toBeDisabled();
	});
});
