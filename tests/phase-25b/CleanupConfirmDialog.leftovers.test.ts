/**
 * Phase 25B — the shared cleanup confirmation dialog fed a `LeftoverItem[]` payload.
 *
 * `CleanupConfirmDialog` was widened to accept `LeftoverItem[]` alongside `CleanupItem[]`/
 * `DevCacheItem[]` (see `src/lib/CleanupConfirmDialog.svelte`'s Props doc comment) rather than
 * gaining a leftover-specific twin: it only ever reads `name`/`path`/`size_bytes`, which every
 * shape carries. This file covers exactly what is specific to this category — the factual
 * "no currently installed Snap or Flatpak" copy — plus the label and the undo warning.
 * `CleanupConfirmDialog.test.ts` (phase-2) already covers cancel, confirm, Escape and the size
 * total.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupConfirmDialog from '../../src/lib/CleanupConfirmDialog.svelte';
import type { LeftoverItem } from '../../src/lib/types';

function leftoverItem(overrides: Partial<LeftoverItem> = {}): LeftoverItem {
	return {
		source: 'snap',
		name: 'discord',
		path: '/home/user/snap/discord',
		size_bytes: 1024 * 1024 * 500,
		modified_unix: null,
		...overrides
	};
}

describe('CleanupConfirmDialog with a LeftoverItem payload', () => {
	it('labels the category as leftover app data', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'leftover_app_data', items: [leftoverItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.getByText(/leftover app data/i)).toBeInTheDocument();
	});

	it('lists a leftover item by its name and size', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'leftover_app_data', items: [leftoverItem({ name: 'org.videolan.VLC', size_bytes: 200 * 1024 * 1024 })] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.getByText('org.videolan.VLC')).toBeInTheDocument();
		// Appears twice — once as the item's own size, once in the dialog's running total,
		// which for a single item is the same figure.
		expect(screen.getAllByText(/200 MB/).length).toBeGreaterThan(0);
	});

	it('states the factual "no currently installed" claim, not a hedge', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'leftover_app_data', items: [leftoverItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(
			screen.getByText(/no currently installed snap or flatpak has this name/i)
		).toBeInTheDocument();
	});

	it('says nothing about authentication, unlike apt archives', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'leftover_app_data', items: [leftoverItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.queryByText(/you will be asked to authenticate/i)).not.toBeInTheDocument();
	});

	it('still warns the action cannot be undone', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'leftover_app_data', items: [leftoverItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.getByText(/cannot be undone/i)).toBeInTheDocument();
	});
});
