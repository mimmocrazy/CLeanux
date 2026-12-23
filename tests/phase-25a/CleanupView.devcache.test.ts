/**
 * Phase 25A — the "Developer Environments" section inside `CleanupView`.
 *
 * Covers what is specific to this section: its auto-scan on first entry, its own
 * loading/populated states, per-ecosystem selection, and that `clearSelection('dev_cache')`
 * clears it independently of the Phase 2 categories. `CleanupView.test.ts` (phase-2) already
 * covers the Cache/Trash/apt-archives behaviour this section does not change.
 *
 * Phase 61C: one grouped list with every row visible (no accordion cards to open), the
 * re-scan moved to the page header (covered in `tests/phase-61c/Cleaner.test.ts`), and the
 * per-ecosystem "Clean Selected" buttons gave way to the shared selection bar.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupView from '../../src/lib/CleanupView.svelte';
import type { DevCacheItem, DevCacheReport } from '../../src/lib/types';

function devItem(overrides: Partial<DevCacheItem> = {}): DevCacheItem {
	return {
		ecosystem: 'rust',
		scope: 'project',
		name: '~/Projects/old-app/target',
		path: '/home/user/Projects/old-app/target',
		size_bytes: 1024,
		modified_unix: null,
		...overrides
	};
}

function devReport(overrides: Partial<DevCacheReport> = {}): DevCacheReport {
	return {
		rust: [],
		node: [],
		python: [],
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		section: 'dev' as const,
		report: null,
		loading: false,
		onScan: vi.fn(),
		onRequestDelete: vi.fn(),
		devCacheReport: null,
		devCacheLoading: false,
		onScanDevCaches: vi.fn(),
		...overrides
	};
}

describe('CleanupView — Developer Environments', () => {
	// Phase 35: this section now auto-scans once on first entry to the `dev` sub-tab (an
	// `$effect` keyed on `section`, not an `onMount`, since `CleanupView` is one shared instance
	// reused across all four sub-tabs), instead of staying idle until its own button is pressed.
	it('auto-scans once on entry when not yet scanned', () => {
		const p = props();
		render(CleanupView, p);

		expect(screen.getByText(/^A scan walks your home directory/)).toBeInTheDocument();
		expect(p.onScanDevCaches).toHaveBeenCalledTimes(1);
	});

	it('does not auto-scan again once a report already exists', () => {
		const p = props({ devCacheReport: devReport() });
		render(CleanupView, p);

		expect(p.onScanDevCaches).not.toHaveBeenCalled();
	});

	it('does not auto-scan again while already loading', () => {
		const p = props({ devCacheLoading: true });
		render(CleanupView, p);

		expect(p.onScanDevCaches).not.toHaveBeenCalled();
	});

	it('a failed first scan becomes an error with "Try again", which re-scans', async () => {
		const p = props({ devCacheError: 'permission denied' });
		render(CleanupView, p);
		p.onScanDevCaches.mockClear();

		expect(screen.getByText('The scan failed')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

		expect(p.onScanDevCaches).toHaveBeenCalledTimes(1);
	});

	it('shows scan progress while scanning', () => {
		render(CleanupView, props({ devCacheLoading: true }));

		expect(screen.getByRole('progressbar', { name: 'Scanning developer environments' })).toBeInTheDocument();
	});

	it('lists items once scanned, grouped under their own ecosystem heading', () => {
		render(
			CleanupView,
			props({
				devCacheReport: devReport({
					rust: [devItem({ name: '~/Projects/a/target' })],
					node: [devItem({ name: '~/Projects/b/node_modules', ecosystem: 'node' })]
				})
			})
		);

		expect(screen.getByRole('heading', { name: 'Rust' })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: 'Node.js' })).toBeInTheDocument();
		expect(screen.getByText('~/Projects/a/target')).toBeInTheDocument();
		expect(screen.getByText('~/Projects/b/node_modules')).toBeInTheDocument();
		// Python found nothing: said, not omitted.
		expect(screen.getByText('Nothing to clean in Python.')).toBeInTheDocument();
	});

	it('reports every empty ecosystem rather than omitting it', () => {
		render(CleanupView, props({ devCacheReport: devReport() }));

		expect(screen.getByText('Nothing to clean in Rust, Node.js, Python.')).toBeInTheDocument();
	});

	it('offers no delete until an item is selected, then requests exactly that item', async () => {
		const p = props({
			devCacheReport: devReport({
				rust: [devItem({ name: '~/Projects/a/target', path: '/home/user/a/target' })]
			})
		});
		render(CleanupView, p);

		expect(screen.queryByRole('button', { name: 'Delete…' })).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('checkbox', { name: /~\/Projects\/a\/target/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));

		expect(p.onRequestDelete).toHaveBeenCalledWith([
			{ category: 'dev_cache', items: [expect.objectContaining({ name: '~/Projects/a/target' })] }
		]);
	});

	it('selecting in one ecosystem does not select items in another', async () => {
		render(
			CleanupView,
			props({
				devCacheReport: devReport({
					rust: [devItem({ name: 'rust-item', path: '/r' })],
					node: [devItem({ name: 'node-item', path: '/n', ecosystem: 'node' })]
				})
			})
		);

		await fireEvent.click(screen.getByRole('checkbox', { name: /rust-item/ }));

		expect(screen.getByRole('checkbox', { name: /rust-item/ })).toBeChecked();
		expect(screen.getByRole('checkbox', { name: /node-item/ })).not.toBeChecked();
		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent(/1 item selected/);
	});

	it('clearSelection("dev_cache") clears its selection', async () => {
		const p = props({
			devCacheReport: devReport({
				rust: [devItem({ name: 'rust-item', path: '/r' })]
			})
		});
		const { component } = render(CleanupView, p);

		await fireEvent.click(screen.getByRole('checkbox', { name: /rust-item/ }));
		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent(/1 item selected/);

		flushSync(() => {
			(component as unknown as { clearSelection: (category: string) => void }).clearSelection(
				'dev_cache'
			);
		});

		// Phase 64: the bar leaves with a short transition of its own.
		await waitFor(() =>
			expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument()
		);
		expect(screen.getByRole('checkbox', { name: /rust-item/ })).not.toBeChecked();
	});
});
