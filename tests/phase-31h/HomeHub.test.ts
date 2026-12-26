/**
 * Phase 31H — the Smart Action Hub: three cards replacing the old separate Updates and
 * Cleanable space cards plus the Smart Scan pillars, and the symmetric 2x2 hardware grid
 * below it.
 *
 * Two things this file pins that no earlier phase's tests cover:
 *
 * 1. Two of the three hub cards navigate — clicking Cleanable Space or System Updates calls
 *    the `onNavigate` callback `App.svelte` wires in, with the tab id the card summarises.
 * 2. The hardware grid below is a plain, symmetric 2x2 of `.metric-card`s (CPU, Memory, Disk,
 *    Network) with no trace of the Updates/Cleanable-space cards that used to live there —
 *    both moved into the hub above.
 *
 * `tests/phase-14`, `phase-19e`, `phase-21a`, `phase-22b`, `phase-23a` and `phase-24b` already
 * cover the hub cards' own figures, colour and scan-state text; this file does not repeat that.
 *
 * Phase 61C rebuilt Home as a focal ("X can be freed", "N updates pending") over a strip of four
 * instruments. The truths above survive with new handles: the focal's own verbs navigate, and the
 * instruments are exactly CPU, Memory, Disk, Network. Phase 71 took "Drop cache…" away.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, Filesystem, SystemVitals, UpdateReport } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const VITALS: SystemVitals = {
	summary: {
		memory_total_kilobytes: 16_000_000,
		memory_available_kilobytes: 10_000_000,
		swap_total_kilobytes: 0,
		swap_used_kilobytes: 0,
		memory_cached_kilobytes: 4_000_000,
		memory_free_kilobytes: 4_000_000,
		load_average: [0.5, 0.4, 0.3],
		core_count: 4,
		nr_threads: 320
	},
	cpu_overall_percent: 42,
	cpu_per_core_percent: [10, 15, 8, 20],
	temperature: { label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null },
	temperatures: [{ label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null }],
	network: { down_bytes_per_second: 0, up_bytes_per_second: 0, interval_seconds: 1 },
	disk_io: { read_bytes_per_second: 0, write_bytes_per_second: 0, interval_seconds: 1 },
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
		reboot_required_by: []
	}
};

const EMPTY_CLEANUP_REPORT: CleanupReport = { cache: [], trash: [], apt_archives: [] };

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
			case 'scan_updates':
				return Promise.resolve(EMPTY_UPDATE_REPORT);
			case 'scan_cleanup':
				return Promise.resolve(EMPTY_CLEANUP_REPORT);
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

describe('the cleanup and updates focal verbs navigate', () => {
	it('sends "cleaner" to onNavigate from the cleanup verb', async () => {
		const onNavigate = vi.fn();
		render(HomeView, { props: { pollMs: 0, onNavigate } });
		await screen.findByText('42%');

		await fireEvent.click(await screen.findByRole('button', { name: 'Open Cleaner' }));

		expect(onNavigate).toHaveBeenCalledExactlyOnceWith('cleaner');
	});

	it('sends "updates" to onNavigate from "Open Updates"', async () => {
		const onNavigate = vi.fn();
		render(HomeView, { props: { pollMs: 0, onNavigate } });
		await screen.findByText('42%');

		await fireEvent.click(screen.getByRole('button', { name: /Open Updates/ }));

		expect(onNavigate).toHaveBeenCalledExactlyOnceWith('updates');
	});

	it('never calls onNavigate on its own — a verb with no callback wired just does nothing', async () => {
		// `onNavigate` defaults to a no-op in HomeView's own props, so App.svelte forgetting
		// to pass one degrades to inert verbs rather than a crash.
		const onNavigate = vi.fn();
		render(HomeView, { props: { pollMs: 0, onNavigate } });
		await screen.findByText('42%');
		expect(onNavigate).not.toHaveBeenCalled();

		const unwired = render(HomeView, { props: { pollMs: 0 } });
		await expect(
			fireEvent.click(unwired.getAllByRole('button', { name: 'Open Cleaner' })[0])
		).resolves.not.toThrow();
	});
});

describe('the instrument strip below the focal', () => {
	it('renders exactly four instruments — CPU, Memory, Disk, Network — and no more', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		const metrics = [...container.querySelectorAll('article.instrument')].map((cell) =>
			cell.getAttribute('data-metric')
		);
		expect(metrics).toEqual(['cpu', 'memory', 'disk', 'network']);
	});

	it('keeps cleanup and updates above the instruments, not among them', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		expect(container.querySelector('.focal .titles[data-metric=cleanup]')).not.toBeNull();
		expect(container.querySelector('.home > .updates[data-metric=updates]')).not.toBeNull();
		expect(container.querySelector('.instruments :is([data-metric=cleanup], [data-metric=updates])')).toBeNull();
	});

	it('no card anywhere on Home still carries the old .updates-card or .cleanup-card class', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		expect(container.querySelector('.updates-card')).toBeNull();
		expect(container.querySelector('.cleanup-card')).toBeNull();
	});
});
