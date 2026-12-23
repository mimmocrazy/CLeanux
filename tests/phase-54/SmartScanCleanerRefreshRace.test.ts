/**
 * Phase 54, fix 2 — a cross-component instance of the same race `PortsView.test.ts` proves
 * in isolation.
 *
 * `HomeView`'s Smart Scan and the Cleaner tab's manual Refresh
 * (`cleanupOrchestration.scanCleanup()`) both write into the same shared `cleanupScan` store.
 * Before this phase neither guarded its write, so whichever call happened to *resolve* last
 * won regardless of which one the user started last. This test starts Smart Scan first, then
 * starts a Cleaner-tab refresh while Smart Scan's own `scan_cleanup` call is still in flight,
 * and resolves the older (Smart Scan) call after the newer (Cleaner refresh) one — proving the
 * stale result is dropped instead of clobbering the fresher one already on screen.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { cleanupOrchestration } from '../../src/lib/stores/cleanupOrchestration.svelte';
import { cleanupScan, resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, SystemVitals, UpdateReport } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const SUMMARY = {
	memory_total_kilobytes: 16_000_000,
	memory_available_kilobytes: 10_000_000,
	swap_total_kilobytes: 2_000_000,
	swap_used_kilobytes: 100_000,
	memory_cached_kilobytes: 4_000_000,
	memory_free_kilobytes: 2_000_000,
	load_average: [0.5, 0.4, 0.3] as [number, number, number],
	core_count: 4,
	nr_threads: 320,
};

function vitalsSample(overrides: Partial<SystemVitals> = {}): SystemVitals {
	return {
		summary: SUMMARY,
		cpu_overall_percent: 42,
		cpu_per_core_percent: [10, 15, 8, 20],
		temperature: { label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null },
		temperatures: [{ label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null }],
		network: { down_bytes_per_second: 2048, up_bytes_per_second: 1536, interval_seconds: 1.5 },
		disk_io: { read_bytes_per_second: 4096, write_bytes_per_second: 0, interval_seconds: 1.5 },
		cpu_frequency_ghz: 2.4,
		cpu_model_name: 'Test CPU',
		task_summary: { process_count: 180, top_by_memory: null },
		network_interface: null,
		has_baseline: true,
		...overrides,
	};
}

function cleanupItem(name: string, sizeBytes: number) {
	return { name, path: `/tmp/${name}`, size_bytes: sizeBytes, original_path: null, deleted_at: null };
}

const MOUNT_REPORT: CleanupReport = { cache: [cleanupItem('mount', 1)], trash: [], apt_archives: [] };
const SMART_SCAN_REPORT: CleanupReport = {
	cache: [cleanupItem('stale-from-smart-scan', 2)],
	trash: [],
	apt_archives: [],
};
const CLEANER_REFRESH_REPORT: CleanupReport = {
	cache: [cleanupItem('fresh-from-cleaner-refresh', 3)],
	trash: [],
	apt_archives: [],
};

const EMPTY_UPDATE_REPORT: UpdateReport = {
	apt: [],
	apt_available: true,
	snaps: [],
	snap_available: true,
	snap_schedule: { timer: null, last: null, next: null },
	flatpaks: [],
	flatpak_available: true,
	context: {
		index_age_seconds: null,
		unattended_upgrades: false,
		reboot_required: false,
		reboot_required_by: [],
	},
};

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
});

describe('Smart Scan vs. Cleaner-tab refresh race (Phase 54)', () => {
	it(
		'a stale Smart Scan result resolving after a fresher Cleaner-tab refresh does not clobber it',
		async () => {
			let scanCleanupCalls = 0;
			const smartScanCall = deferred<CleanupReport>();
			const cleanerRefreshCall = deferred<CleanupReport>();

			invoke.mockImplementation((command: string) => {
				switch (command) {
					case 'system_vitals':
						return Promise.resolve(vitalsSample());
					case 'list_filesystems':
						return Promise.resolve([]);
					case 'scan_updates':
						return Promise.resolve(EMPTY_UPDATE_REPORT);
					case 'scan_cleanup':
						scanCleanupCalls += 1;
						if (scanCleanupCalls === 1) return Promise.resolve(MOUNT_REPORT);
						if (scanCleanupCalls === 2) return smartScanCall.promise;
						if (scanCleanupCalls === 3) return cleanerRefreshCall.promise;
						return Promise.reject(new Error('unexpected extra scan_cleanup call'));
					default:
						return Promise.reject(new Error(`unexpected command ${command}`));
				}
			});

			const { component } = render(HomeView);

			// Wait for the vitals poll and the mount-time auto-scan (Phase 23A's unguarded
			// `ensureScanned`, call #1) to settle before starting the race itself.
			await screen.findByText('42%');
			await waitFor(() => expect(scanCleanupCalls).toBe(1));

			// Smart Scan starts — its own `scan_cleanup` call (#2) is the older, slower one. Phase 61C:
			// with the auto-scan's result on screen, Smart Scan is started from the page header's
			// Refresh, which App wires to the view's exported `rescan()`.
			component.rescan();
			await waitFor(() => expect(scanCleanupCalls).toBe(2));

			// While Smart Scan's call is still pending, the Cleaner tab's Refresh fires — the
			// exact function `App.svelte` wires to it — starting the newer call (#3).
			void cleanupOrchestration.scanCleanup();
			await waitFor(() => expect(scanCleanupCalls).toBe(3));

			// The newer call resolves first.
			cleanerRefreshCall.resolve(CLEANER_REFRESH_REPORT);
			await waitFor(() => expect(cleanupScan.result).toEqual(CLEANER_REFRESH_REPORT));

			// The older, stale Smart Scan call resolves last — it must not overwrite the newer
			// result already applied above.
			smartScanCall.resolve(SMART_SCAN_REPORT);
			await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_updates'));

			expect(cleanupScan.result).toEqual(CLEANER_REFRESH_REPORT);
		},
	);
});
