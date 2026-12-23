/**
 * Phase 2 — the confirmation dialog shown before anything is actually deleted.
 *
 * Mirrors `TerminateDialog`'s tests: every item is listed with its exact size, cancelling
 * leaves everything untouched, and the apt-archives category says it will need
 * authentication before the user commits.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupConfirmDialog from '../../src/lib/CleanupConfirmDialog.svelte';
import type { CleanupCategory, CleanupItem } from '../../src/lib/types';

function item(overrides: Partial<CleanupItem> = {}): CleanupItem {
	return {
		name: 'app-a',
		path: '/home/user/.cache/app-a',
		size_bytes: 1024,
		original_path: null,
		deleted_at: null,
		...overrides
	};
}

/** Phase 61C: the dialog takes groups; one group is the single-category case these cover. */
function props({
	category = 'cache',
	items = [item()]
}: { category?: CleanupCategory; items?: CleanupItem[] } = {}) {
	return {
		groups: [{ category, items }],
		onCancel: vi.fn(),
		onConfirm: vi.fn()
	};
}

describe('CleanupConfirmDialog', () => {
	it('lists every item rather than a summary', () => {
		render(
			CleanupConfirmDialog,
			props({ items: [item({ name: 'app-a' }), item({ name: 'app-b', path: '/x/app-b' })] })
		);

		expect(screen.getByText('app-a')).toBeInTheDocument();
		expect(screen.getByText('app-b')).toBeInTheDocument();
	});

	it('shows the total size, not just a count', () => {
		render(
			CleanupConfirmDialog,
			props({ items: [item({ size_bytes: 1024 }), item({ path: '/x/b', size_bytes: 1024 })] })
		);

		expect(screen.getByText(/2\.0 kB/)).toBeInTheDocument();
	});

	it('warns that the action cannot be undone', () => {
		render(CleanupConfirmDialog, props());

		expect(screen.getByText(/cannot be undone/i)).toBeInTheDocument();
	});

	it('cancelling calls onCancel without confirming', async () => {
		const p = props();
		render(CleanupConfirmDialog, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(p.onCancel).toHaveBeenCalled();
		expect(p.onConfirm).not.toHaveBeenCalled();
	});

	it('confirming calls onConfirm for a plain-click category', async () => {
		const p = props({ category: 'cache' });
		render(CleanupConfirmDialog, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

		expect(p.onConfirm).toHaveBeenCalled();
	});

	it('confirming calls onConfirm for a hold-to-delete category', async () => {
		vi.useFakeTimers();
		const p = props({ category: 'large_files' });
		render(CleanupConfirmDialog, p);

		const button = screen.getByRole('button', { name: 'Hold to delete' });
		await fireEvent.mouseDown(button);
		await vi.advanceTimersByTimeAsync(3500);

		expect(p.onConfirm).toHaveBeenCalled();
		vi.useRealTimers();
	});

	it.each(['cache', 'trash', 'apt_archives', 'dev_cache'] as const)(
		'%s gets a plain click-to-confirm button, not the hold-to-delete friction',
		(category) => {
			render(CleanupConfirmDialog, props({ category }));

			expect(screen.queryByRole('button', { name: 'Delete' })).toBeInTheDocument();
			expect(screen.queryByRole('button', { name: 'Hold to delete' })).not.toBeInTheDocument();
		}
	);

	it.each(['leftover_app_data', 'large_files'] as const)(
		'%s keeps the hold-to-delete friction',
		(category) => {
			render(CleanupConfirmDialog, props({ category }));

			expect(screen.queryByRole('button', { name: 'Hold to delete' })).toBeInTheDocument();
			expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
		}
	);

	it('warns about authentication only for the apt-archives category', () => {
		render(CleanupConfirmDialog, props({ category: 'apt_archives' }));

		expect(screen.getByText(/you will be asked to authenticate/i)).toBeInTheDocument();
	});

	it('says nothing about authentication for user-owned categories', () => {
		render(CleanupConfirmDialog, props({ category: 'trash' }));

		expect(screen.queryByText(/you will be asked to authenticate/i)).not.toBeInTheDocument();
	});

	it('closes on Escape', async () => {
		const p = props();
		render(CleanupConfirmDialog, p);

		await fireEvent.keyDown(window, { key: 'Escape' });

		expect(p.onCancel).toHaveBeenCalled();
	});
});
