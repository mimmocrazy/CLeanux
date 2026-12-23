/**
 * Phase 6 — the confirmation dialog, which is apt's own simulation and not a summary of it.
 *
 * Everything checked here is a thing the user would otherwise discover afterwards: the
 * dependency nobody selected, the transaction that would remove software, the phased package
 * being installed ahead of its rollout, and the fact that this cannot be interrupted.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import UpdateConfirmDialog from '../../src/lib/UpdateConfirmDialog.svelte';

const SIMULATION = {
	install: ['software-properties-common', 'python3-software-properties'],
	remove: [],
	phased: [],
	held_back: [],
	upgraded: 2,
	newly_installed: 0,
	to_remove: 0,
	not_upgraded: 0,
	parsed: true
};

function mount(change: Record<string, unknown>) {
	const onCancel = vi.fn();
	const onConfirm = vi.fn();
	render(UpdateConfirmDialog, {
		change: {
			kind: 'apt_selected',
			names: ['software-properties-common'],
			simulation: SIMULATION,
			aheadOfRollout: [],
			needsAuthentication: true,
			...change
		},
		onCancel,
		onConfirm
	});
	return { onCancel, onConfirm };
}

describe('UpdateConfirmDialog', () => {
	it('lists every package apt would install, individually', () => {
		mount({});

		expect(screen.getByText(/apt would install 2 packages/i)).toBeInTheDocument();
		expect(screen.getByText(/^software-properties-common/)).toBeInTheDocument();
		expect(screen.getByText(/^python3-software-properties/)).toBeInTheDocument();
	});

	it('marks the dependency the user never selected', () => {
		// Reconnaissance found this exact pair: naming one package pulled in another. Learning
		// that afterwards, from a sentence saying more was installed than was asked for, is the
		// outcome this line exists to prevent.
		mount({});

		expect(screen.getByText(/pulled in as a dependency/i)).toBeInTheDocument();
		expect(screen.getByText(/1 package was not selected by you/i)).toBeInTheDocument();
	});

	it('says the transaction will be refused when apt would remove something', () => {
		mount({
			simulation: { ...SIMULATION, remove: ['libfoo1'], to_remove: 1 }
		});

		expect(screen.getByText(/would.*remove/i)).toBeInTheDocument();
		expect(screen.getByText(/libfoo1/)).toBeInTheDocument();
		expect(screen.getByText(/sudo apt full-upgrade/)).toBeInTheDocument();
	});

	it('says a phased selection is being installed ahead of the rollout', () => {
		mount({ aheadOfRollout: ['software-properties-common'] });

		expect(screen.getByText(/ahead of that rollout/i)).toBeInTheDocument();
	});

	it('says nothing about the rollout when nothing phased was selected', () => {
		mount({});

		expect(screen.queryByText(/ahead of that rollout/i)).not.toBeInTheDocument();
	});

	it('states plainly that apt would install nothing', () => {
		mount({
			kind: 'apt_all',
			names: [],
			simulation: { ...SIMULATION, install: [], upgraded: 0, not_upgraded: 2 }
		});

		expect(screen.getByText(/apt would install nothing/i)).toBeInTheDocument();
	});

	it('warns when apt’s answer could not be read, rather than showing an empty plan', () => {
		mount({ simulation: { ...SIMULATION, install: [], parsed: false } });

		expect(screen.getByText(/could not be read/i)).toBeInTheDocument();
	});

	it('warns when there is no simulation at all', () => {
		mount({ simulation: null });

		expect(screen.getByText(/could not be asked what this would do/i)).toBeInTheDocument();
	});

	it('says what happens to an edited configuration file', () => {
		mount({});

		expect(screen.getByText(/never overwritten/i)).toBeInTheDocument();
	});

	it('says it cannot be interrupted', () => {
		mount({});

		expect(screen.getByText(/cannot be interrupted/i)).toBeInTheDocument();
	});

	it('says whether authentication will be asked for', () => {
		const { unmount } = render(UpdateConfirmDialog, {
			change: {
				kind: 'flatpak_user',
				names: ['com.obsproject.Studio'],
				simulation: null,
				aheadOfRollout: [],
				needsAuthentication: false
			},
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});
		expect(screen.getByText(/nothing will ask you to authenticate/i)).toBeInTheDocument();
		unmount();

		mount({});
		expect(screen.getByText(/you will be asked to authenticate/i)).toBeInTheDocument();
	});

	it('cancels on Escape without confirming', async () => {
		const { onCancel, onConfirm } = mount({});

		await fireEvent.keyDown(window, { key: 'Escape' });

		expect(onCancel).toHaveBeenCalled();
		expect(onConfirm).not.toHaveBeenCalled();
	});

	// Phase 61E: the button says the title's verb — "Upgrade the selected packages?" → Upgrade.
	it('confirms only when the upgrade button is pressed', async () => {
		const { onConfirm } = mount({});

		expect(onConfirm).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade' }));

		expect(onConfirm).toHaveBeenCalledTimes(1);
	});
});
