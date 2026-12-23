/**
 * Phase 25C — the shared cleanup confirmation dialog fed a `LargeFileItem[]` payload.
 *
 * `CleanupConfirmDialog` was widened to accept `LargeFileItem[]` alongside `CleanupItem[]`/
 * `DevCacheItem[]`/`LeftoverItem[]` (see `src/lib/CleanupConfirmDialog.svelte`'s Props doc
 * comment) rather than gaining a large-files-specific twin: it only ever reads
 * `name`/`path`/`size_bytes`, which every shape carries. This file covers exactly what is
 * specific to this category — the "these are your own files" copy, distinct from Leftovers'
 * "no currently installed app" claim since there is no installed-app check here at all.
 * `CleanupConfirmDialog.test.ts` (phase-2) already covers cancel, confirm, Escape and the size
 * total.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupConfirmDialog from '../../src/lib/CleanupConfirmDialog.svelte';
import type { LargeFileItem } from '../../src/lib/types';

function largeFileItem(overrides: Partial<LargeFileItem> = {}): LargeFileItem {
	return {
		folder: 'download',
		name: '~/Downloads/ubuntu-24.04.iso',
		path: '/home/user/Downloads/ubuntu-24.04.iso',
		size_bytes: 1024 * 1024 * 1500,
		modified_unix: 1_700_000_000,
		...overrides
	};
}

describe('CleanupConfirmDialog with a LargeFileItem payload', () => {
	it('labels the category as large files', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'large_files', items: [largeFileItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.getByRole('region', { name: 'Large files' })).toBeInTheDocument();
	});

	it('lists a large file by its name and size', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'large_files', items: [largeFileItem({ name: '~/Videos/dump.mp4', size_bytes: 300 * 1024 * 1024 })] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.getByText('~/Videos/dump.mp4')).toBeInTheDocument();
		// Appears twice — once as the item's own size, once in the dialog's running total,
		// which for a single item is the same figure.
		expect(screen.getAllByText(/300 MB/).length).toBeGreaterThan(0);
	});

	it('states plainly these are personal files, not cache or app residue', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'large_files', items: [largeFileItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.getByText(/these are your own files/i)).toBeInTheDocument();
	});

	it('makes no "currently installed" claim, unlike Leftover App Data', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'large_files', items: [largeFileItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.queryByText(/no currently installed/i)).not.toBeInTheDocument();
	});

	it('says nothing about authentication, unlike apt archives', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'large_files', items: [largeFileItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.queryByText(/you will be asked to authenticate/i)).not.toBeInTheDocument();
	});

	it('still warns the action cannot be undone', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'large_files', items: [largeFileItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.getByText(/cannot be undone/i)).toBeInTheDocument();
	});
});
