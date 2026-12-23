/**
 * Phase 35 — auto-scan on sub-tab entry.
 *
 * `CleanupView` is a single shared instance across all four Cleaner sub-tabs (only its
 * `section` prop changes on tab switch; it never remounts), so the dev/leftovers/bigfiles
 * auto-scan is implemented as an `$effect` keyed on `section`, not an `onMount`. These tests
 * cover the cross-section behaviour that implies: only the entered sub-tab scans, switching to
 * a new unscanned sub-tab scans exactly that one, and revisiting an already-scanned sub-tab
 * does not re-fire. Each section's own idle/loading/populated states are covered in
 * `tests/phase-25a/25b/25c`, updated alongside this phase for the same auto-scan change.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupView from '../../src/lib/CleanupView.svelte';
import type { DevCacheReport } from '../../src/lib/types';

function devReport(overrides: Partial<DevCacheReport> = {}): DevCacheReport {
	return { rust: [], node: [], python: [], ...overrides };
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
		leftoversReport: null,
		leftoversLoading: false,
		onScanLeftovers: vi.fn(),
		largeFilesReport: null,
		largeFilesLoading: false,
		onScanLargeFiles: vi.fn(),
		...overrides
	};
}

describe('CleanupView — auto-scan on sub-tab entry', () => {
	it('scans only the sub-tab currently entered, never its unvisited siblings', () => {
		const p = props({ section: 'dev' });
		render(CleanupView, p);

		expect(p.onScanDevCaches).toHaveBeenCalledTimes(1);
		expect(p.onScanLeftovers).not.toHaveBeenCalled();
		expect(p.onScanLargeFiles).not.toHaveBeenCalled();
	});

	it('scans each new sub-tab on first entry, without re-scanning the one just left', async () => {
		const p = props({ section: 'dev' });
		const { rerender } = render(CleanupView, p);
		expect(p.onScanDevCaches).toHaveBeenCalledTimes(1);

		await rerender({ ...p, section: 'leftovers' });
		expect(p.onScanLeftovers).toHaveBeenCalledTimes(1);
		expect(p.onScanDevCaches).toHaveBeenCalledTimes(1);

		await rerender({ ...p, section: 'bigfiles' });
		expect(p.onScanLargeFiles).toHaveBeenCalledTimes(1);
		expect(p.onScanLeftovers).toHaveBeenCalledTimes(1);
	});

	it('does not re-scan on revisiting a sub-tab that already has a report', async () => {
		const p = props({ section: 'dev', devCacheReport: devReport() });
		const { rerender } = render(CleanupView, p);
		expect(p.onScanDevCaches).not.toHaveBeenCalled();

		await rerender({ ...p, section: 'leftovers' });
		await rerender({ ...p, section: 'dev' });

		expect(p.onScanDevCaches).not.toHaveBeenCalled();
	});

	it('the cache sub-tab keeps its own Phase 2 onMount scan, untouched by this effect', () => {
		const p = props({ section: 'cache', report: null, loading: false });
		render(CleanupView, p);

		expect(p.onScan).toHaveBeenCalledTimes(1);
		expect(p.onScanDevCaches).not.toHaveBeenCalled();
		expect(screen.queryByText(/developer environments not scanned yet/i)).not.toBeInTheDocument();
	});
});
