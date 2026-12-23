/**
 * Phase 61D.3 — the disk throughput histories behind the Home Disk card's mirror chart.
 *
 * Same convention as the network series: the window is a window in time, so a poll with no
 * `disk_io` (the backend's first reading, with nothing yet to difference) pushes a gap, never a
 * zero and never nothing. The store is a module singleton, so its fields are reset directly,
 * as `tests/phase-43/vitals-refresh-controller.test.ts` does.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SPARK_HISTORY } from '../../src/lib/sparkline';
import type { SystemVitals } from '../../src/lib/types';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { vitalsRefresh } = await import('../../src/lib/stores/vitalsRefresh.svelte');

function vitalsSample(overrides: Partial<SystemVitals> = {}): SystemVitals {
	return {
		summary: {
			memory_total_kilobytes: 16_000_000,
			memory_available_kilobytes: 10_000_000,
			swap_total_kilobytes: 0,
			swap_used_kilobytes: 0,
			memory_cached_kilobytes: 4_000_000,
			memory_free_kilobytes: 2_000_000,
			load_average: [0.52, 0.41, 0.33],
			core_count: 4,
			nr_threads: 742
		},
		cpu_overall_percent: 42,
		cpu_per_core_percent: [10, 15, 8, 20],
		temperature: null,
		temperatures: [],
		network: null,
		disk_io: null,
		cpu_frequency_ghz: 2.4,
		cpu_model_name: 'Test CPU',
		task_summary: { process_count: 312, top_by_memory: null },
		network_interface: null,
		has_baseline: true,
		...overrides
	};
}

function diskSample(read: number, write: number): SystemVitals {
	return vitalsSample({ disk_io: { read_bytes_per_second: read, write_bytes_per_second: write, interval_seconds: 1 } });
}

beforeEach(() => {
	invoke.mockReset();
	vitalsRefresh.vitals = null;
	vitalsRefresh.vitalsError = null;
	vitalsRefresh.diskReadHistory = [];
	vitalsRefresh.diskWriteHistory = [];
});

describe('disk throughput history', () => {
	it('records a read and a write rate per poll', async () => {
		invoke.mockResolvedValueOnce(diskSample(1000, 250));
		await vitalsRefresh.refresh();
		invoke.mockResolvedValueOnce(diskSample(4000, 0));
		await vitalsRefresh.refresh();

		expect(vitalsRefresh.diskReadHistory).toEqual([1000, 4000]);
		expect(vitalsRefresh.diskWriteHistory).toEqual([250, 0]);
	});

	it('records a poll with no disk_io as a gap in both directions, never as a zero', async () => {
		invoke.mockResolvedValueOnce(vitalsSample({ disk_io: null }));
		await vitalsRefresh.refresh();
		invoke.mockResolvedValueOnce(diskSample(1000, 250));
		await vitalsRefresh.refresh();

		expect(vitalsRefresh.diskReadHistory).toEqual([null, 1000]);
		expect(vitalsRefresh.diskWriteHistory).toEqual([null, 250]);
	});

	it(`keeps the last ${SPARK_HISTORY} readings, dropping the oldest`, async () => {
		for (let i = 0; i < SPARK_HISTORY + 5; i++) {
			invoke.mockResolvedValueOnce(diskSample(i, i * 2));
			await vitalsRefresh.refresh();
		}

		expect(vitalsRefresh.diskReadHistory).toHaveLength(SPARK_HISTORY);
		expect(vitalsRefresh.diskWriteHistory).toHaveLength(SPARK_HISTORY);
		expect(vitalsRefresh.diskReadHistory[0]).toBe(5);
		expect(vitalsRefresh.diskReadHistory.at(-1)).toBe(SPARK_HISTORY + 4);
	});

	it('leaves the history untouched when the poll itself fails', async () => {
		invoke.mockResolvedValueOnce(diskSample(1000, 250));
		await vitalsRefresh.refresh();
		invoke.mockRejectedValueOnce(new Error('ipc down'));
		await vitalsRefresh.refresh();

		expect(vitalsRefresh.diskReadHistory).toEqual([1000]);
		expect(vitalsRefresh.vitalsError).toMatch(/ipc down/);
	});
});
