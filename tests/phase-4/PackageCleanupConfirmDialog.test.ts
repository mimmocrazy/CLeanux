/**
 * Phase 4 — the confirmation step before anything is removed.
 *
 * The project's guiding principle in one component: every revision and every ref named
 * individually, never a count on its own, and no route out of the dialog that removes
 * anything by accident.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import PackageCleanupConfirmDialog from '../../src/lib/PackageCleanupConfirmDialog.svelte';
import type { SnapRevision, UnusedRef } from '../../src/lib/types';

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

function ref(overrides: Partial<UnusedRef> = {}): UnusedRef {
	return {
		id: 'org.kde.Platform',
		branch: '5.15-25.08',
		installation: 'system',
		size_bytes: 974_300_000,
		...overrides
	};
}

describe('PackageCleanupConfirmDialog — snap revisions', () => {
	function props(overrides: Record<string, unknown> = {}) {
		return {
			revisions: [revision()],
			onCancel: vi.fn(),
			onConfirm: vi.fn(),
			...overrides
		};
	}

	it('names every revision, never only a count', () => {
		render(
			PackageCleanupConfirmDialog,
			props({
				revisions: [
					revision(),
					revision({ name: 'code', revision: '252', selector: 'code:252' })
				]
			})
		);

		expect(screen.getByText('brave')).toBeInTheDocument();
		expect(screen.getByText('code')).toBeInTheDocument();
		expect(screen.getByText(/1\.92\.143 · revision 658/)).toBeInTheDocument();
	});

	it('says the running version and the data are untouched', () => {
		render(PackageCleanupConfirmDialog, props());

		expect(
			screen.getByText(/version you currently run is not in this list/)
		).toBeInTheDocument();
	});

	it('warns that removal is one revision at a time, so it can partly fail', () => {
		render(PackageCleanupConfirmDialog, props());

		expect(screen.getByText(/some to succeed and others to fail/)).toBeInTheDocument();
	});

	it('says authentication will be required', () => {
		render(PackageCleanupConfirmDialog, props());

		expect(screen.getByText('You will be asked to authenticate.')).toBeInTheDocument();
	});

	it('removes nothing on cancel', async () => {
		const p = props();
		render(PackageCleanupConfirmDialog, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(p.onCancel).toHaveBeenCalledOnce();
		expect(p.onConfirm).not.toHaveBeenCalled();
	});

	it('removes nothing on Escape', async () => {
		const p = props();
		render(PackageCleanupConfirmDialog, p);

		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(p.onCancel).toHaveBeenCalledOnce();
		expect(p.onConfirm).not.toHaveBeenCalled();
	});

	it('removes nothing when the backdrop is clicked', async () => {
		const p = props();
		render(PackageCleanupConfirmDialog, p);

		await fireEvent.click(document.querySelector('.backdrop')!);
		expect(p.onCancel).toHaveBeenCalledOnce();
		expect(p.onConfirm).not.toHaveBeenCalled();
	});

	it('removes only on the explicit confirmation', async () => {
		const p = props();
		render(PackageCleanupConfirmDialog, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
		expect(p.onConfirm).toHaveBeenCalledOnce();
	});
});

describe('PackageCleanupConfirmDialog — flatpak runtimes', () => {
	function props(overrides: Record<string, unknown> = {}) {
		return {
			refs: [ref()],
			installation: 'system' as const,
			onCancel: vi.fn(),
			onConfirm: vi.fn(),
			...overrides
		};
	}

	it('names every ref', () => {
		render(
			PackageCleanupConfirmDialog,
			props({ refs: [ref(), ref({ id: 'org.freedesktop.Sdk', branch: '25.08' })] })
		);

		expect(screen.getByText('org.kde.Platform/5.15-25.08')).toBeInTheDocument();
		expect(screen.getByText('org.freedesktop.Sdk/25.08')).toBeInTheDocument();
	});

	it('admits flatpak recomputes the set, so it may differ from this list', () => {
		// The one genuine imprecision in this phase. Saying it is the alternative to a
		// dialog that quietly implies a guarantee it cannot give.
		render(PackageCleanupConfirmDialog, props());

		expect(screen.getByText(/decides again when the cleanup runs/)).toBeInTheDocument();
	});

	it('requires authentication for the system installation', () => {
		render(PackageCleanupConfirmDialog, props());

		expect(screen.getByText('You will be asked to authenticate.')).toBeInTheDocument();
	});

	it('does not for the user installation', () => {
		render(
			PackageCleanupConfirmDialog,
			props({ installation: 'user', refs: [ref({ installation: 'user' })] })
		);

		expect(screen.getByText(/will not be asked to authenticate/)).toBeInTheDocument();
	});

	it('removes nothing on cancel, Escape or the backdrop', async () => {
		const p = props();
		render(PackageCleanupConfirmDialog, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await fireEvent.keyDown(window, { key: 'Escape' });
		await fireEvent.click(document.querySelector('.backdrop')!);

		expect(p.onConfirm).not.toHaveBeenCalled();
	});
});
