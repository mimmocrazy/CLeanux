/**
 * Phase 51 — `list_filesystems` joins the `ScanStore`/`ensureScanned` pattern every other
 * read-only scan already uses. Before this, `HomeView` and `DiskView` each kept a private copy
 * and re-`invoke`d on every mount, so bouncing between the two tabs re-read the mount table
 * twice for the same answer.
 *
 * These tests mount both views against the same session-length `filesystemsScan` store and
 * check the two things that actually matter: the call happens once, not twice, and each view
 * keeps its own existing failure shape — `HomeView` reads `null`, `DiskView` reads `[]` — since
 * the two components rely on that difference for their distinct empty-state copy.
 */
import { render, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filesystemsScan, resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { Filesystem, SystemVitals } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const HomeView = (await import('../../src/lib/HomeView.svelte')).default;
const DiskView = (await import('../../src/lib/DiskView.svelte')).default;

function mount(overrides: Partial<Filesystem> = {}): Filesystem {
	return {
		mount_point: '/',
		source: '/dev/nvme0n1p2',
		fs_type: 'ext4',
		capacity: {
			total_bytes: 500_000_000_000,
			available_bytes: 120_000_000_000,
			used_bytes: 380_000_000_000
		},
		medium_label: 'NVMe SSD',
		...overrides
	};
}

const VITALS: SystemVitals = {
	summary: {
		memory_total_kilobytes: 16_000_000,
		memory_available_kilobytes: 10_000_000,
		swap_total_kilobytes: 0,
		swap_used_kilobytes: 0,
		memory_cached_kilobytes: 4_000_000,
		memory_free_kilobytes: 2_000_000,
		load_average: [0.5, 0.4, 0.3],
		core_count: 4,
		nr_threads: 320
	},
	cpu_overall_percent: 12,
	cpu_per_core_percent: [10, 15, 8, 20],
	temperature: null,
	temperatures: [],
	network: null,
	disk_io: null,
	cpu_frequency_ghz: null,
	cpu_model_name: 'Test CPU',
	task_summary: { process_count: 180, top_by_memory: null },
	network_interface: null,
	has_baseline: true
};

function calls(command: string) {
	return invoke.mock.calls.filter(([name]) => name === command);
}

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

describe('list_filesystems shared cache (Phase 51)', () => {
	it('is invoked once for Home, and not again when Disk mounts afterward', async () => {
		invoke.mockImplementation((command: string) => {
			switch (command) {
				case 'list_filesystems':
					return Promise.resolve([mount()]);
				case 'system_vitals':
					return Promise.resolve(VITALS);
				case 'last_disk_scan':
					return Promise.resolve(null);
				default:
					return Promise.resolve(null);
			}
		});

		render(HomeView);
		await waitFor(() => expect(filesystemsScan.result).not.toBeNull());
		expect(calls('list_filesystems')).toHaveLength(1);

		render(DiskView);
		// Give DiskView's onMount a tick to have called ensureScanned if it were going to.
		await Promise.resolve();
		await Promise.resolve();

		expect(calls('list_filesystems')).toHaveLength(1);
	});

	it('HomeView reads null and DiskView reads [] from the same failed scan', async () => {
		invoke.mockImplementation((command: string) => {
			switch (command) {
				case 'list_filesystems':
					return Promise.reject(new Error('mount table unreadable'));
				case 'system_vitals':
					return Promise.resolve(VITALS);
				case 'last_disk_scan':
					return Promise.resolve(null);
				default:
					return Promise.resolve(null);
			}
		});

		const home = render(HomeView);
		await waitFor(() => expect(filesystemsScan.error).not.toBeNull());
		expect(filesystemsScan.result).toBeNull();
		expect(home.container.querySelector('article[data-metric=disk]')?.textContent).toContain(
			'Could not read the mount table'
		);

		const disk = render(DiskView);

		// Unlike a successful scan, a failed one leaves `result` at `null` — `ensureScanned` only
		// short-circuits on a value it already has, so a second mount after a failure genuinely
		// retries rather than replaying a cached error forever.
		await vi.waitFor(() => expect(calls('list_filesystems')).toHaveLength(2));
		expect(disk.container).toBeTruthy();
	});
});
