/**
 * Phase 23A — the shared auto-scan guard, and the contract it gives every caller.
 *
 * `ensureScanned` is the one thing that changed to make Home, Updates and Apps & runtimes
 * auto-scan without either duplicating an `invoke` or blocking first paint. Three claims:
 *
 * 1. **Once per session, whoever asks.** A result already in the store answers immediately; a
 *    flight already running is shared rather than started twice.
 * 2. **Failure lands on the store, not on the caller.** Nobody who calls this awaits it — it is
 *    always `void`-ed — so a rejection that propagated would be an unhandled rejection nobody
 *    could catch.
 * 3. **Fire-and-forget really means it.** `HomeView`'s `onMount` must return, and the shell must
 *    paint, before either scan resolves — that was the user's explicit requirement, not an
 *    implementation detail.
 *
 * Disk staying manual, and Updates/PackagesView scanning on mount, are pinned in
 * `tests/phase-18c/cross-tab-caching.test.ts`, `tests/phase-6/UpdatesView.test.ts` and
 * `tests/phase-4/PackagesView.test.ts`. This file does not repeat those; it covers the guard
 * itself and the two behaviours specific to `HomeView` (the fire-and-forget contract and Smart
 * Scan's deliberate bypass of the cache).
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { ensureScanned, resetScanStores, updatesScan } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, Filesystem, SystemVitals, UpdateReport } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const VITALS: SystemVitals = {
	summary: {
		memory_total_kilobytes: 16_000_000,
		memory_available_kilobytes: 10_000_000,
		swap_total_kilobytes: 2_000_000,
		swap_used_kilobytes: 100_000,
		memory_cached_kilobytes: 4_000_000,
		memory_free_kilobytes: 2_000_000,
		load_average: [0.5, 0.4, 0.3],
		core_count: 4,
		nr_threads: 320
	},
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
	has_baseline: true
};

function filesystem(overrides: Partial<Filesystem> = {}): Filesystem {
	return {
		source: '/dev/nvme0n1p2',
		mount_point: '/',
		fs_type: 'ext4',
		capacity: {
			total_bytes: 500_000_000_000,
			used_bytes: 300_000_000_000,
			available_bytes: 200_000_000_000
		},
		medium_label: 'NVMe SSD',
		...overrides
	};
}

const CLEANUP: CleanupReport = { cache: [], trash: [], apt_archives: [] };

const UPDATES: UpdateReport = {
	apt: [],
	apt_available: true,
	snaps: [],
	snap_available: false,
	snap_schedule: { timer: null, last: null, next: null },
	flatpaks: [],
	flatpak_available: false,
	context: {
		index_age_seconds: null,
		unattended_upgrades: false,
		reboot_required: false,
		reboot_required_by: []
	}
};

function respond(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return typeof value === 'function' ? (value as () => unknown)() : Promise.resolve(value);
		}
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(VITALS);
			case 'list_filesystems':
				return Promise.resolve([filesystem()]);
			case 'scan_cleanup':
				return Promise.resolve(CLEANUP);
			case 'scan_updates':
				return Promise.resolve(UPDATES);
			default:
				return Promise.resolve(null);
		}
	});
}

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	respond();
});

describe('ensureScanned', () => {
	it('invokes once for two concurrent callers, sharing the one flight', async () => {
		let resolve!: (value: UpdateReport) => void;
		invoke.mockImplementation(() => new Promise((r) => (resolve = r)));

		const first = ensureScanned(updatesScan, 'scan_updates');
		const second = ensureScanned(updatesScan, 'scan_updates');
		expect(invoke).toHaveBeenCalledTimes(1);

		resolve(UPDATES);
		expect(await first).toEqual(UPDATES);
		expect(await second).toEqual(UPDATES);
	});

	it('invokes zero times once a result already exists', async () => {
		invoke.mockResolvedValue(UPDATES);
		await ensureScanned(updatesScan, 'scan_updates');
		invoke.mockClear();

		const again = await ensureScanned(updatesScan, 'scan_updates');

		expect(invoke).not.toHaveBeenCalled();
		expect(again).toEqual(UPDATES);
	});

	it('lands a rejection on store.error rather than throwing back into the caller', async () => {
		invoke.mockRejectedValue(new Error('apt is locked'));

		const result = await ensureScanned(updatesScan, 'scan_updates');

		expect(result).toBeNull();
		expect(updatesScan.error).toContain('apt is locked');
		expect(updatesScan.result).toBeNull();
	});

	it('clears pending and the shared flight once the call settles, on both paths', async () => {
		invoke.mockResolvedValueOnce(UPDATES);
		await ensureScanned(updatesScan, 'scan_updates');
		expect(updatesScan.pending).toBe(false);

		resetScanStores();
		invoke.mockRejectedValueOnce(new Error('nope'));
		await ensureScanned(updatesScan, 'scan_updates');
		expect(updatesScan.pending).toBe(false);
	});
});

describe("HomeView's fire-and-forget contract", () => {
	it("onMount returns, and the dashboard paints, before either scan resolves", async () => {
		let releaseCleanup!: (value: CleanupReport) => void;
		let releaseUpdates!: (value: UpdateReport) => void;
		respond({
			scan_cleanup: () => new Promise((resolve) => (releaseCleanup = resolve)),
			scan_updates: () => new Promise((resolve) => (releaseUpdates = resolve))
		});

		render(HomeView);

		// The shell is already up — nothing about first paint waited on either scan.
		await screen.findByText('42%');
		expect(invoke).toHaveBeenCalledWith('scan_cleanup');
		expect(invoke).toHaveBeenCalledWith('scan_updates');
		expect(updatesScan.result).toBeNull();

		releaseCleanup(CLEANUP);
		releaseUpdates(UPDATES);
		await waitFor(() => expect(updatesScan.result).not.toBeNull());
	});

	it('shows "Scanning…" on both Command Strip capsules while their scan is in flight', async () => {
		// Phase 61C: the focal figures (`.titles h2`, `.updates h2`) carry every state, as the
		// Command Strip's `.pillar-main-number` did before them.
		respond({
			scan_cleanup: () => new Promise(() => {}),
			scan_updates: () => new Promise(() => {})
		});

		const { container } = render(HomeView);

		await waitFor(() =>
			expect(
				container.querySelector('.updates h2')?.textContent
			).toBe('Scanning…')
		);
		expect(
			container.querySelector('.titles h2')?.textContent
		).toBe('Scanning…');
	});

	it("Smart Scan re-measures even though a session result already exists", async () => {
		const { container, component } = render(HomeView);
		await waitFor(() =>
			expect(
				container.querySelector('.updates h2')?.textContent
			).not.toBe('Scanning…')
		);
		await waitFor(() => expect(updatesScan.result).not.toBeNull());
		invoke.mockClear();

		// Phase 61C: with a result on screen, the rescan is the page header's Refresh — App calls
		// the view's exported `rescan()`, which runs Smart Scan.
		component.rescan();

		await waitFor(() =>
			expect(invoke.mock.calls.filter(([command]) => command === 'scan_updates')).toHaveLength(1)
		);
		// Smart Scan bypasses ensureScanned entirely — it must not have gone through the guard
		// that made the automatic scan a once-per-session no-op.
		expect(invoke).toHaveBeenCalledWith('scan_cleanup');
	});
});
