/**
 * Phase 61C — shared fixtures for the Home screen tests in this directory.
 *
 * Every figure here is invented: no test reads the machine running it.
 */
import type { CleanupItem, CleanupReport, Filesystem, SystemVitals, UpdateReport, Upgrade } from '../../src/lib/types';

export const VITALS: SystemVitals = {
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

export function filesystem(overrides: Partial<Filesystem> = {}): Filesystem {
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

export function item(name: string, sizeBytes: number): CleanupItem {
	return {
		name,
		path: `/tmp/cleanux-fixture/${name}`,
		size_bytes: sizeBytes,
		original_path: null,
		deleted_at: null
	};
}

export function upgrade(name: string): Upgrade {
	return {
		name,
		architecture: 'amd64',
		from_version: '1.0',
		to_version: '1.1',
		origin: 'resolute-updates',
		security: false,
		status: 'ready'
	};
}

export const EMPTY_CLEANUP: CleanupReport = { cache: [], trash: [], apt_archives: [] };

export function updateReport(overrides: Partial<UpdateReport> = {}): UpdateReport {
	return {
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
		},
		...overrides
	};
}

/** A Home backend: every command answered from `overrides` first, then a quiet default. */
export function homeBackend(overrides: Record<string, () => Promise<unknown>> = {}) {
	return (command: string) => {
		if (command in overrides) return overrides[command]();
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(VITALS);
			case 'list_filesystems':
				return Promise.resolve([filesystem()]);
			case 'scan_updates':
				return Promise.resolve(updateReport());
			case 'scan_cleanup':
				return Promise.resolve(EMPTY_CLEANUP);
			default:
				return Promise.resolve(null);
		}
	};
}
