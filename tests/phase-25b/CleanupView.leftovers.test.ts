/**
 * Phase 25B — the "Leftover App Data" section inside `CleanupView`.
 *
 * Covers what is specific to this section: it starts idle rather than auto-scanning, its own
 * loading/populated states, per-source (Snap/Flatpak) selection, and that
 * `clearSelection('leftover_app_data')` clears it independently of the other categories.
 * `CleanupView.test.ts` (phase-2) and `CleanupView.devcache.test.ts` (phase-25a) already cover
 * the behaviour this section does not change.
 *
 * Phase 61C: one grouped list with every row visible (no accordion cards to open), the
 * re-scan moved to the page header (covered in `tests/phase-61c/Cleaner.test.ts`), and the
 * per-source "Clean Selected" buttons gave way to the shared selection bar.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupView from '../../src/lib/CleanupView.svelte';
import type { LeftoverItem, LeftoverReport } from '../../src/lib/types';

function leftoverItem(overrides: Partial<LeftoverItem> = {}): LeftoverItem {
	return {
		source: 'snap',
		name: 'discord',
		path: '/home/user/snap/discord',
		size_bytes: 1024,
		modified_unix: null,
		...overrides
	};
}

function leftoverReport(overrides: Partial<LeftoverReport> = {}): LeftoverReport {
	return {
		snap: [],
		flatpak: [],
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		section: 'leftovers' as const,
		report: null,
		loading: false,
		onScan: vi.fn(),
		onRequestDelete: vi.fn(),
		leftoversReport: null,
		leftoversLoading: false,
		onScanLeftovers: vi.fn(),
		...overrides
	};
}

describe('CleanupView — Leftover App Data', () => {
	// Phase 35: this section now auto-scans once on first entry to the `leftovers` sub-tab (an
	// `$effect` keyed on `section`, not an `onMount`, since `CleanupView` is one shared instance
	// reused across all four sub-tabs), instead of staying idle until its own button is pressed.
	it('auto-scans once on entry when not yet scanned', () => {
		const p = props();
		render(CleanupView, p);

		expect(screen.getByText(/^A scan lists every folder under ~\/snap/)).toBeInTheDocument();
		expect(p.onScanLeftovers).toHaveBeenCalledTimes(1);
	});

	it('does not auto-scan again once a report already exists', () => {
		const p = props({ leftoversReport: leftoverReport() });
		render(CleanupView, p);

		expect(p.onScanLeftovers).not.toHaveBeenCalled();
	});

	it('does not auto-scan again while already loading', () => {
		const p = props({ leftoversLoading: true });
		render(CleanupView, p);

		expect(p.onScanLeftovers).not.toHaveBeenCalled();
	});

	it('a failed first scan becomes an error with "Try again", which re-scans', async () => {
		const p = props({ leftoversError: 'permission denied' });
		render(CleanupView, p);
		p.onScanLeftovers.mockClear();

		expect(screen.getByText('The scan failed')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

		expect(p.onScanLeftovers).toHaveBeenCalledTimes(1);
	});

	it('shows scan progress while scanning', () => {
		render(CleanupView, props({ leftoversLoading: true }));

		expect(screen.getByRole('progressbar', { name: 'Scanning for leftover app data' })).toBeInTheDocument();
	});

	it('lists items once scanned, grouped under their own source heading', () => {
		render(
			CleanupView,
			props({
				leftoversReport: leftoverReport({
					snap: [leftoverItem({ name: 'discord' })],
					flatpak: [leftoverItem({ name: 'org.videolan.VLC', source: 'flatpak' })]
				})
			})
		);

		expect(screen.getByRole('heading', { name: /^Snap/ })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: /^Flatpak/ })).toBeInTheDocument();
		expect(screen.getByText('discord')).toBeInTheDocument();
		expect(screen.getByText('org.videolan.VLC')).toBeInTheDocument();
	});

	it('says once, in each heading, that this is app data rather than cache', () => {
		render(
			CleanupView,
			props({ leftoversReport: leftoverReport({ snap: [leftoverItem({ name: 'discord' })] }) })
		);

		expect(screen.getByRole('heading', { name: 'Snap' }).closest('header')).toHaveTextContent('app data, not cache');
	});

	it('reports every empty source rather than omitting it', () => {
		render(CleanupView, props({ leftoversReport: leftoverReport() }));

		expect(screen.getByText('Nothing to clean in Snap, Flatpak.')).toBeInTheDocument();
	});

	it('offers no delete until an item is selected, then requests exactly that item', async () => {
		const p = props({
			leftoversReport: leftoverReport({
				snap: [leftoverItem({ name: 'discord', path: '/home/user/snap/discord' })]
			})
		});
		render(CleanupView, p);

		expect(screen.queryByRole('button', { name: 'Delete…' })).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('checkbox', { name: /discord/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));

		expect(p.onRequestDelete).toHaveBeenCalledWith([
			{ category: 'leftover_app_data', items: [expect.objectContaining({ name: 'discord' })] }
		]);
	});

	it('selecting in one source does not select items in the other', async () => {
		render(
			CleanupView,
			props({
				leftoversReport: leftoverReport({
					snap: [leftoverItem({ name: 'snap-item', path: '/s' })],
					flatpak: [leftoverItem({ name: 'flatpak-item', path: '/f', source: 'flatpak' })]
				})
			})
		);

		await fireEvent.click(screen.getByRole('checkbox', { name: /snap-item/ }));

		expect(screen.getByRole('checkbox', { name: /snap-item/ })).toBeChecked();
		expect(screen.getByRole('checkbox', { name: /flatpak-item/ })).not.toBeChecked();
	});

	it('"Select all safe" never selects leftover app data — nothing here is classified Safe', () => {
		const { component } = render(
			CleanupView,
			props({
				leftoversReport: leftoverReport({
					snap: [leftoverItem({ name: 'discord' })]
				})
			})
		);

		flushSync(() => {
			(component as unknown as { selectSafe: () => void }).selectSafe();
		});

		expect(screen.getByRole('checkbox', { name: /discord/ })).not.toBeChecked();
		expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument();
	});

	it('clearSelection("leftover_app_data") clears its selection', async () => {
		const p = props({
			leftoversReport: leftoverReport({
				snap: [leftoverItem({ name: 'snap-item', path: '/s' })]
			})
		});
		const { component } = render(CleanupView, p);

		await fireEvent.click(screen.getByRole('checkbox', { name: /snap-item/ }));
		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent(/1 item selected/);

		flushSync(() => {
			(component as unknown as { clearSelection: (category: string) => void }).clearSelection(
				'leftover_app_data'
			);
		});

		// Phase 64: the bar leaves with a short transition of its own.
		await waitFor(() =>
			expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument()
		);
	});
});
