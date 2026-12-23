/**
 * Phase 2 — previewing and selecting what to clean.
 *
 * The behaviour that matters most: nothing is deleted from here directly, selection is per
 * item rather than per category, and the apt-archives category says up front that it will
 * need authentication — the same "preview before touching anything" principle already
 * covered for terminating processes.
 *
 * Phase 61C replaced the accordion cards with one grouped, ruled list per sub-tab and the
 * per-category "Clean Selected" buttons with one selection bar: ticking an item puts it in the
 * bar, and the bar's "Delete…" hands the selection to the parent, which previews it. Item rows
 * are always visible, so nothing here needs to open a card first.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupView from '../../src/lib/CleanupView.svelte';
import type { CleanupItem, CleanupReport } from '../../src/lib/types';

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

function report(overrides: Partial<CleanupReport> = {}): CleanupReport {
	return {
		cache: [item()],
		trash: [],
		apt_archives: [],
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		section: 'cache' as const,
		report: null,
		loading: false,
		onScan: vi.fn(),
		onRequestDelete: vi.fn(),
		...overrides
	};
}

describe('CleanupView', () => {
	it('shows nothing scanned yet before a scan has run', () => {
		render(CleanupView, props());

		expect(screen.getByText(/nothing scanned yet/i)).toBeInTheDocument();
	});

	it('scans once on entry when nothing has been scanned yet', async () => {
		const p = props();
		render(CleanupView, p);

		expect(p.onScan).toHaveBeenCalledTimes(1);
	});

	it('shows scan progress, not an empty result, while the first scan runs', () => {
		render(CleanupView, props({ loading: true }));

		expect(screen.getByRole('progressbar', { name: 'Scanning cleanable items' })).toBeInTheDocument();
		expect(screen.queryByText(/nothing to clean/i)).not.toBeInTheDocument();
	});

	it('lists every item once scanned, not a rolled-up count', async () => {
		render(CleanupView, props({ report: report({ cache: [item({ name: 'app-a' }), item({ name: 'app-b', path: '/x/app-b' })] }) }));

		expect(screen.getByText('app-a')).toBeInTheDocument();
		expect(screen.getByText('app-b')).toBeInTheDocument();
	});

	it('shows a trashed item alongside where it came from', async () => {
		render(
			CleanupView,
			props({
				report: report({
					trash: [
						item({
							name: 'deleted-file.txt',
							path: '/trash/files/deleted-file.txt',
							original_path: '/home/user/Documents/deleted-file.txt'
						})
					]
				})
			})
		);

		expect(screen.getByText(/from \/home\/user\/Documents\/deleted-file\.txt/)).toBeInTheDocument();
	});

	it('says the apt archive category needs authentication', () => {
		render(
			CleanupView,
			props({
				report: report({ apt_archives: [item({ name: 'foo.deb', path: '/var/cache/apt/archives/foo.deb' })] })
			})
		);

		expect(screen.getByText(/requires authentication/i)).toBeInTheDocument();
	});

	it('says nothing about authentication for the user-owned categories', () => {
		render(CleanupView, props({ report: report() }));

		expect(screen.queryByText(/requires authentication/i)).not.toBeInTheDocument();
	});

	it('offers no delete verb until an item is selected', () => {
		render(CleanupView, props({ report: report() }));

		expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Delete…' })).not.toBeInTheDocument();
	});

	it('selecting an item enables deletion and shows the running total', async () => {
		render(
			CleanupView,
			props({ report: report({ cache: [item({ name: 'app-a', size_bytes: 2048 })] }) })
		);

		await fireEvent.click(screen.getByRole('checkbox', { name: /app-a/ }));

		const bar = screen.getByRole('region', { name: 'Selection' });
		expect(bar).toHaveTextContent(/1 item selected/);
		expect(bar).toHaveTextContent('2.0 kB');
		expect(screen.getByRole('button', { name: 'Delete…' })).toBeEnabled();
	});

	it('requests deletion of exactly the selected items, not the whole category', async () => {
		const p = props({
			report: report({
				cache: [item({ name: 'app-a', path: '/c/app-a' }), item({ name: 'app-b', path: '/c/app-b' })]
			})
		});
		render(CleanupView, p);

		await fireEvent.click(screen.getByRole('checkbox', { name: /app-a/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));

		expect(p.onRequestDelete).toHaveBeenCalledWith([
			{ category: 'cache', items: [expect.objectContaining({ name: 'app-a' })] }
		]);
	});

	it('reports an empty category rather than omitting it', () => {
		render(CleanupView, props({ report: report({ cache: [], trash: [], apt_archives: [] }) }));

		// Phase 47: dnf_cache joined cache/trash/apt_archives as a fourth core section — this
		// fixture leaves it unset, so it renders empty too. Phase 61C says all four in one line.
		expect(
			screen.getByText(
				'Nothing to clean in Application cache, Trash, Downloaded package files (apt), Downloaded package files (dnf).'
			)
		).toBeInTheDocument();
	});
});
