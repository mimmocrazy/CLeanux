/**
 * Phase 31T — Snap's own master Select-All.
 *
 * `FlatpakUnusedList` was believed to have a master Select-All to replicate onto Snap; it does
 * not (`flatpak uninstall --unused` has no per-ref form, so the card has no selection UI at
 * all — see its own doc comment). What Snap actually gains is a tri-state control matching the
 * real pattern used everywhere else in the app (`DpkgView`, `CleanupView`'s categories,
 * `AptUpdatesCard`): checked when every revision is selected, unchecked when none are,
 * indeterminate in between, and it flips the whole selection either way.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import SnapRevisionsList from '../../src/lib/SnapRevisionsList.svelte';
import type { SnapRevision } from '../../src/lib/types';

function revision(overrides: Partial<SnapRevision> = {}): SnapRevision {
	return {
		name: 'brave',
		revision: '658',
		selector: 'brave:658',
		version: '1.92.143',
		channel: 'latest/stable',
		size_bytes: 211_050_496,
		is_active: false,
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		available: true,
		revisions: [
			revision(),
			revision({ name: 'code', revision: '252', selector: 'code:252' })
		],
		totalBytes: 709_124_096,
		loading: false,
		onScan: vi.fn(),
		onRequestRemove: vi.fn(),
		...overrides
	};
}

function list(): HTMLElement {
	// Phase 61C: a ruled group named by its own section, not an accordion card.
	return screen.getByRole('region', { name: 'Old snap revisions' });
}

function masterCheckbox(): HTMLInputElement {
	// Index 0 is the master control in the group head; every other checkbox belongs to a row.
	return within(list()).getAllByRole('checkbox')[0] as HTMLInputElement;
}

describe('SnapRevisionsList master Select-All', () => {
	it('starts unchecked and not indeterminate when nothing is selected', () => {
		render(SnapRevisionsList, props());
		const master = masterCheckbox();
		expect(master.checked).toBe(false);
		expect(master.indeterminate).toBe(false);
		expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument();
	});

	it('selects every revision when clicked', async () => {
		render(SnapRevisionsList, props());

		await fireEvent.click(masterCheckbox());

		expect(masterCheckbox().checked).toBe(true);
		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent('2 revisions selected');
	});

	it('deselects every revision when clicked again with all selected', async () => {
		render(SnapRevisionsList, props());

		await fireEvent.click(masterCheckbox());
		await fireEvent.click(masterCheckbox());

		expect(masterCheckbox().checked).toBe(false);
		expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument();
	});

	it('reads indeterminate when some, but not all, revisions are selected', async () => {
		render(SnapRevisionsList, props());

		await fireEvent.click(within(list()).getAllByRole('checkbox')[1] as HTMLInputElement);

		expect(masterCheckbox().indeterminate).toBe(true);
		expect(masterCheckbox().checked).toBe(false);
	});

	it('is absent when there is nothing to select', () => {
		render(SnapRevisionsList, props({ revisions: [], totalBytes: 0 }));

		expect(screen.getByText(/No old revisions/)).toBeInTheDocument();
		expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
	});
});
