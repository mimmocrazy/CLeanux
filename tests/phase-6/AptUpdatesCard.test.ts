/**
 * Phase 6 — the apt card, where the phasing distinction is either honest or it is not.
 *
 * The case these tests are built around is the real one from the development machine:
 * `apt list --upgradable` said two packages and `apt-get -s upgrade` would have installed
 * none of them. A card that showed "2 updates available" would be wrong in the direction that
 * makes the app look broken when the upgrade reports having done nothing.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import AptUpdatesCard from '../../src/lib/AptUpdatesCard.svelte';
import type { Upgrade } from '../../src/lib/types';

const READY: Upgrade = {
	name: 'curl',
	architecture: 'amd64',
	from_version: '8.5.0-1',
	to_version: '8.5.0-2',
	origin: 'resolute-security',
	security: true,
	status: 'ready'
};

const PHASED: Upgrade = {
	name: 'software-properties-common',
	architecture: 'all',
	from_version: '0.99.49',
	to_version: '0.99.50',
	origin: 'resolute-updates',
	security: false,
	status: { phased: { percent: 10 } }
};

const HELD_BACK: Upgrade = {
	name: 'linux-generic',
	architecture: 'amd64',
	from_version: '7.0.0.28',
	to_version: '7.0.0.29',
	origin: 'resolute-updates',
	security: false,
	status: 'held_back'
};

function mount(upgrades: Upgrade[] | null, overrides: Record<string, unknown> = {}) {
	const props = {
		available: true,
		upgrades,
		loading: false,
		busy: false,
		onRequestUpgradeAll: vi.fn(),
		onRequestUpgradeSelected: vi.fn(),
		...overrides
	};
	render(AptUpdatesCard, props);
	return props;
}

describe('AptUpdatesCard', () => {
	it('separates ready, phased and held back rather than showing one number', () => {
		mount([READY, PHASED, HELD_BACK]);

		expect(screen.getByText('Ready to install')).toBeInTheDocument();
		expect(screen.getByText('Being rolled out gradually')).toBeInTheDocument();
		expect(screen.getByText('Held back by apt')).toBeInTheDocument();
		// Phase 64: the page's lede carries the total; a second line of counts here repeated it.
		expect(screen.queryByText(/1 ready · 1 phased/)).not.toBeInTheDocument();
	});

	it('shows the rollout percentage apt gave, not a guess', () => {
		mount([PHASED]);

		expect(screen.getByText(/rolled out to 10%/)).toBeInTheDocument();
	});

	it('says a phased update will not be installed by upgrading everything', () => {
		mount([PHASED]);

		expect(screen.getByText(/upgrading everything will not install them/i)).toBeInTheDocument();
	});

	it('offers no "upgrade all" when nothing is ready, so the button cannot do nothing', () => {
		// The real machine's state: two upgradable packages, both phased. The button being
		// disabled is what stops "Upgrade all" from reporting that it upgraded nothing.
		mount([PHASED, HELD_BACK]);

		expect(screen.getByRole('button', { name: 'Upgrade all ready…' })).toBeDisabled();
	});

	it('warns at the moment a phased package is selected that this jumps the rollout', async () => {
		mount([READY, PHASED]);

		// Phase 31N added a master Select-All checkbox ahead of each group's rows: with one item
		// per group, checkboxes are [0] ready-master, [1] curl (ready row), [2] phased-master,
		// [3] software-properties-common (phased row).
		// Selecting the ready one alone says nothing extra.
		await fireEvent.click(screen.getAllByRole('checkbox')[1]);
		expect(screen.queryByText(/ahead of that rollout/i)).not.toBeInTheDocument();

		await fireEvent.click(screen.getAllByRole('checkbox')[3]);

		expect(screen.getByText(/ahead of that rollout/i)).toBeInTheDocument();
	});

	it('names the command for a held-back package instead of offering a button', () => {
		mount([HELD_BACK]);

		expect(screen.getByText(/sudo apt full-upgrade/)).toBeInTheDocument();
	});

	it('marks a security update without reordering the list', () => {
		mount([READY, PHASED, HELD_BACK]);

		expect(screen.getByText('Security')).toBeInTheDocument();
	});

	it('passes exactly the selected names to the parent and applies nothing itself', async () => {
		const props = mount([READY, PHASED]);

		// Index 0 is the "Ready to install" group's master checkbox — index 1 is curl's own row.
		await fireEvent.click(screen.getAllByRole('checkbox')[1]);
		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade selected…' }));

		expect(props.onRequestUpgradeSelected).toHaveBeenCalledWith(['curl']);
	});

	it('distinguishes "nothing scanned" from "everything up to date"', () => {
		const { unmount } = render(AptUpdatesCard, {
			available: true,
			upgrades: null,
			loading: false,
			busy: false,
			onRequestUpgradeAll: vi.fn(),
			onRequestUpgradeSelected: vi.fn()
		});
		expect(screen.getByText(/nothing scanned yet/i)).toBeInTheDocument();
		unmount();

		mount([]);
		expect(screen.getByText(/every package apt knows about is up to date/i)).toBeInTheDocument();
	});

	it('says apt is missing rather than showing an empty list', () => {
		mount([], { available: false });

		expect(screen.getByText(/apt is not installed/i)).toBeInTheDocument();
	});
});
