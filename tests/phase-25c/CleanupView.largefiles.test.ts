/**
 * Phase 25C — the "Large & Old Files" section inside `CleanupView`.
 *
 * Covers what is specific to this section: it starts idle rather than auto-scanning, its own
 * loading/populated states, a single flat largest-first list (not per-key cards like Dev/
 * Leftovers), the folder hint and relative-age text on each row, that Clean Selected requests
 * exactly the selection with category `'large_files'`, that there is no "Clean Safe" button, and
 * that `clearSelection('large_files')` clears it independently of the other categories.
 * `CleanupView.test.ts` (phase-2), `CleanupView.devcache.test.ts` (phase-25a) and
 * `CleanupView.leftovers.test.ts` (phase-25b) already cover the behaviour this section does not
 * change.
 *
 * Phase 61C: every row visible (no accordion card to open), the re-scan moved to the page
 * header and the threshold to the header's filter row (both covered in
 * `tests/phase-61c/Cleaner.test.ts`), and "Clean Selected" gave way to the shared selection bar.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupView from '../../src/lib/CleanupView.svelte';
import type { LargeFileItem } from '../../src/lib/types';

function largeFileItem(overrides: Partial<LargeFileItem> = {}): LargeFileItem {
	return {
		folder: 'download',
		name: '~/Downloads/ubuntu.iso',
		path: '/home/user/Downloads/ubuntu.iso',
		size_bytes: 300 * 1024 * 1024,
		modified_unix: null,
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		section: 'bigfiles' as const,
		report: null,
		loading: false,
		onScan: vi.fn(),
		onRequestDelete: vi.fn(),
		largeFilesReport: null,
		largeFilesLoading: false,
		onScanLargeFiles: vi.fn(),
		minSizeBytes: 100 * 1024 * 1024,
		...overrides
	};
}

describe('CleanupView — Large & Old Files', () => {
	// Phase 35: this section now auto-scans once on first entry to the `bigfiles` sub-tab (an
	// `$effect` keyed on `section`, not an `onMount`, since `CleanupView` is one shared instance
	// reused across all four sub-tabs), instead of staying idle until its own button is pressed.
	it('auto-scans once on entry when not yet scanned', () => {
		const p = props();
		render(CleanupView, p);

		expect(screen.getByText(/^A scan lists every file at or above the threshold/)).toBeInTheDocument();
		expect(p.onScanLargeFiles).toHaveBeenCalledTimes(1);
	});

	it('does not auto-scan again once a report already exists', () => {
		const p = props({ largeFilesReport: [] });
		render(CleanupView, p);

		expect(p.onScanLargeFiles).not.toHaveBeenCalled();
	});

	it('does not auto-scan again while already loading', () => {
		const p = props({ largeFilesLoading: true });
		render(CleanupView, p);

		expect(p.onScanLargeFiles).not.toHaveBeenCalled();
	});

	it('a failed first scan becomes an error with "Try again", which re-scans', async () => {
		const p = props({ largeFilesError: 'permission denied' });
		render(CleanupView, p);
		p.onScanLargeFiles.mockClear();

		expect(screen.getByText('The scan failed')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

		expect(p.onScanLargeFiles).toHaveBeenCalledTimes(1);
	});

	it('shows scan progress while scanning', () => {
		render(CleanupView, props({ largeFilesLoading: true }));

		expect(screen.getByRole('progressbar', { name: 'Scanning for large files' })).toBeInTheDocument();
	});

	it('lists every result in one flat, largest-first list with folder hint and relative age', async () => {
		render(
			CleanupView,
			props({
				largeFilesReport: [
					largeFileItem({
						name: '~/Downloads/ubuntu.iso',
						path: '/home/user/Downloads/ubuntu.iso',
						folder: 'download',
						size_bytes: 300 * 1024 * 1024,
						modified_unix: null
					}),
					largeFileItem({
						name: '~/Videos/dump.mp4',
						path: '/home/user/Videos/dump.mp4',
						folder: 'videos',
						size_bytes: 100 * 1024 * 1024,
						modified_unix: Math.floor(Date.now() / 1000)
					})
				]
			})
		);

		expect(screen.getByText('~/Downloads/ubuntu.iso')).toBeInTheDocument();
		expect(screen.getByText('~/Videos/dump.mp4')).toBeInTheDocument();
		expect(screen.getByText('Downloads · modification time unknown')).toBeInTheDocument();
		expect(screen.getByText('Videos · Last modified today')).toBeInTheDocument();
		// Largest first: the 300 MB file's row comes before the 100 MB one.
		const names = screen.getAllByText(/^~\//).map((el) => el.textContent);
		expect(names).toEqual(['~/Downloads/ubuntu.iso', '~/Videos/dump.mp4']);
	});

	it('reports nothing found at the threshold rather than an empty list with no explanation', () => {
		render(CleanupView, props({ largeFilesReport: [] }));

		expect(screen.getByText(/Nothing found at or above/)).toHaveTextContent('Nothing found at or above 100 MB.');
	});

	it('keeps Clean Selected disabled until an item is selected, then requests exactly that item', async () => {
		const p = props({
			largeFilesReport: [
				largeFileItem({ name: '~/Downloads/ubuntu.iso', path: '/home/user/Downloads/ubuntu.iso' })
			]
		});
		render(CleanupView, p);

		expect(screen.queryByRole('button', { name: 'Delete…' })).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('checkbox', { name: /ubuntu\.iso/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));

		expect(p.onRequestDelete).toHaveBeenCalledWith([
			{ category: 'large_files', items: [expect.objectContaining({ name: '~/Downloads/ubuntu.iso' })] }
		]);
	});

	it('"Select all safe" never selects your own files — nothing here is classified Safe', () => {
		const { component } = render(
			CleanupView,
			props({
				largeFilesReport: [largeFileItem()]
			})
		);

		flushSync(() => {
			(component as unknown as { selectSafe: () => void }).selectSafe();
		});

		expect(screen.getByRole('checkbox', { name: /ubuntu\.iso/ })).not.toBeChecked();
		expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument();
	});

	it('clearSelection("large_files") clears its selection', async () => {
		const p = props({
			largeFilesReport: [largeFileItem({ name: '~/Downloads/ubuntu.iso', path: '/d/u.iso' })]
		});
		const { component } = render(CleanupView, p);

		await fireEvent.click(screen.getByRole('checkbox', { name: /ubuntu\.iso/ }));
		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent(/1 item selected/);

		flushSync(() => {
			(component as unknown as { clearSelection: (category: string) => void }).clearSelection(
				'large_files'
			);
		});

		// Phase 64: the bar leaves with a short transition of its own.
		await waitFor(() =>
			expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument()
		);
	});
});
