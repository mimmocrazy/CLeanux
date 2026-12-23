/**
 * Phase 47 — the dnf card.
 *
 * Unlike `AptUpdatesCard`, dnf has no phased-rollout or held-back concept: `dnf
 * check-update` gives one flat list, so the distinction this card has to get right is a
 * different one — "nothing scanned yet" vs. "scan ran and found nothing" vs. "scan failed",
 * since a failed scan and a genuinely up-to-date system both leave `upgrades` as `[]`.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import DnfUpdatesCard from '../../src/lib/DnfUpdatesCard.svelte';
import type { Upgrade } from '../../src/lib/types';

// dnf's own known-limitations, reflected in the fixtures: `from_version` is always blank
// (`dnf check-update` never reports the installed version) and `security` is always false
// (no second `--security` invocation is made).
const CURL: Upgrade = {
	name: 'curl',
	architecture: 'x86_64',
	from_version: '',
	to_version: '8.9.1-2.fc41',
	origin: 'updates',
	security: false,
	status: 'ready'
};

const BASH: Upgrade = {
	name: 'bash',
	architecture: 'x86_64',
	from_version: '',
	to_version: '5.2.32-1.fc41',
	origin: 'updates',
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
		onRequestUpgradeSelected: vi.fn(),
		...overrides
	};
	render(DnfUpdatesCard, props);
	return props;
}

describe('DnfUpdatesCard', () => {
	it('lists every upgrade dnf reported, as one flat group', () => {
		mount([CURL, BASH]);

		expect(screen.getByText('curl')).toBeInTheDocument();
		expect(screen.getByText('8.9.1-2.fc41')).toBeInTheDocument();
		expect(screen.getByText('bash')).toBeInTheDocument();
	});

	it('distinguishes "nothing scanned" from "everything up to date"', () => {
		const { unmount } = render(DnfUpdatesCard, {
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
		expect(screen.getByText('Up to date')).toBeInTheDocument();
		expect(screen.getByText(/every package dnf knows about is up to date/i)).toBeInTheDocument();
	});

	it('says "asking dnf" while a scan is in flight, not "nothing scanned yet"', () => {
		mount(null, { loading: true });

		expect(screen.getByText(/asking dnf/i)).toBeInTheDocument();
		expect(screen.queryByText(/nothing scanned yet/i)).not.toBeInTheDocument();
	});

	it('shows the scan failure, not a false "up to date", when the scan errored', () => {
		// An empty upgrades list can mean either "genuinely current" or "the scan failed" —
		// this is the one place those two must never render the same.
		mount([], { error: 'no network: could not contact any configured repository' });

		expect(screen.getByText(/the dnf scan failed/i)).toBeInTheDocument();
		expect(
			screen.getByText(/no network: could not contact any configured repository/i)
		).toBeInTheDocument();
		expect(screen.queryByText(/up to date/i)).not.toBeInTheDocument();
	});

	it('says dnf is missing rather than showing an empty list', () => {
		mount([], { available: false });

		expect(screen.getByText(/dnf is not installed/i)).toBeInTheDocument();
	});

	it('passes exactly the selected names to the parent and applies nothing itself', async () => {
		const props = mount([CURL, BASH]);

		// Index 0 is the group's own "select all" master checkbox; index 1 is curl's row.
		await fireEvent.click(screen.getAllByRole('checkbox')[1]);
		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade selected…' }));

		expect(props.onRequestUpgradeSelected).toHaveBeenCalledWith(['curl']);
		expect(props.onRequestUpgradeAll).not.toHaveBeenCalled();
	});

	it('disables "Upgrade selected" until something is picked', () => {
		mount([CURL]);

		// Phase 61D: the verb lives in the selection bar, which is absent at zero.
		expect(screen.queryByRole('button', { name: 'Upgrade selected…' })).not.toBeInTheDocument();
	});

	it('offers no "Upgrade all" when the list is empty, so the button cannot do nothing', () => {
		mount([]);

		expect(screen.queryByRole('button', { name: 'Upgrade all…' })).not.toBeInTheDocument();
	});

	it('disables both actions while a privileged action is already in flight', async () => {
		mount([CURL], { busy: true });

		expect(screen.getByRole('button', { name: 'Upgrade all…' })).toBeDisabled();
		await fireEvent.click(screen.getAllByRole('checkbox')[1]);
		expect(screen.getByRole('button', { name: 'Upgrade selected…' })).toBeDisabled();
	});

	it('selects every row via the master checkbox and clears again on second click', async () => {
		const props = mount([CURL, BASH]);
		const master = screen.getAllByRole('checkbox')[0];

		await fireEvent.click(master);
		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade selected…' }));
		expect(props.onRequestUpgradeSelected).toHaveBeenLastCalledWith(['curl', 'bash']);

		await fireEvent.click(master);
		expect(screen.queryByRole('button', { name: 'Upgrade selected…' })).not.toBeInTheDocument();
	});
});
