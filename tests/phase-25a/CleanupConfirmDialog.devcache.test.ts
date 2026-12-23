/**
 * Phase 25A — the shared cleanup confirmation dialog fed a `DevCacheItem[]` payload.
 *
 * `CleanupConfirmDialog` was widened to accept `DevCacheItem[]` alongside `CleanupItem[]`
 * (see `src/lib/CleanupConfirmDialog.svelte`'s Props doc comment) rather than gaining a
 * dev-cache-specific twin: it only ever reads `name`/`path`/`size_bytes`, which both shapes
 * carry. This file covers exactly what is specific to that shape — `CleanupConfirmDialog.test.ts`
 * (phase-2) already covers everything else (cancel, confirm, Escape, the size total).
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupConfirmDialog from '../../src/lib/CleanupConfirmDialog.svelte';
import type { DevCacheItem } from '../../src/lib/types';

function devItem(overrides: Partial<DevCacheItem> = {}): DevCacheItem {
	return {
		ecosystem: 'rust',
		scope: 'project',
		name: '~/Projects/old-app/target',
		path: '/home/user/Projects/old-app/target',
		size_bytes: 1024 * 1024 * 500,
		modified_unix: null,
		...overrides
	};
}

describe('CleanupConfirmDialog with a DevCacheItem payload', () => {
	it('labels the category as developer environments', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'dev_cache', items: [devItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.getByText(/developer environments/i)).toBeInTheDocument();
	});

	it('lists a dev-cache item by its ~/-relative name and size', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'dev_cache', items: [devItem({ name: '~/Projects/old-app/node_modules', size_bytes: 200 * 1024 * 1024 })] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.getByText('~/Projects/old-app/node_modules')).toBeInTheDocument();
		// Appears twice — once as the item's own size, once in the dialog's running total,
		// which for a single item is the same figure.
		expect(screen.getAllByText(/200 MB/).length).toBeGreaterThan(0);
	});

	it('says nothing about authentication, unlike apt archives', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'dev_cache', items: [devItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.queryByText(/you will be asked to authenticate/i)).not.toBeInTheDocument();
	});

	it('still warns the action cannot be undone', () => {
		render(CleanupConfirmDialog, {
			groups: [{ category: 'dev_cache', items: [devItem()] }],
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});

		expect(screen.getByText(/cannot be undone/i)).toBeInTheDocument();
	});
});
