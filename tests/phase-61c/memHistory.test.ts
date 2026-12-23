/**
 * Phase 61C — `vitalsRefresh.memHistory`, the series behind the Home Memory cell's trace.
 *
 * - each poll pushes memory in use as a percentage of total: `total - available`, the same
 *   figure the cell headlines, so the trace and the number can never disagree;
 * - a poll with no usable total pushes `null` — a gap — rather than a zero or nothing at all;
 * - the series is capped by `pushSample`, the same window the network traces keep.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SPARK_HISTORY } from '../../src/lib/sparkline';
import { memoryUsedPercentOf, vitalsRefresh } from '../../src/lib/stores/vitalsRefresh.svelte';
import type { SystemVitals } from '../../src/lib/types';
import { VITALS } from './fixtures';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

function withMemory(total: number, available: number): SystemVitals {
	return {
		...VITALS,
		summary: { ...VITALS.summary!, memory_total_kilobytes: total, memory_available_kilobytes: available }
	};
}

beforeEach(() => {
	invoke.mockReset();
	vitalsRefresh.vitals = null;
	vitalsRefresh.vitalsError = null;
	vitalsRefresh.memHistory = [];
});

describe('memoryUsedPercentOf', () => {
	it('is (total - available) / total, as a percentage', () => {
		expect(memoryUsedPercentOf(withMemory(16_000_000, 10_000_000))).toBeCloseTo(37.5);
	});

	it('is null, never 0, without a usable total', () => {
		expect(memoryUsedPercentOf(withMemory(0, 0))).toBeNull();
		expect(memoryUsedPercentOf(null)).toBeNull();
	});

	it('never goes negative when available briefly reads above total', () => {
		expect(memoryUsedPercentOf(withMemory(1_000, 1_200))).toBe(0);
	});
});

describe('vitalsRefresh.memHistory', () => {
	it('pushes one percentage per poll', async () => {
		invoke.mockResolvedValueOnce(withMemory(16_000_000, 10_000_000));
		invoke.mockResolvedValueOnce(withMemory(16_000_000, 8_000_000));

		await vitalsRefresh.refresh();
		await vitalsRefresh.refresh();

		expect(vitalsRefresh.memHistory).toHaveLength(2);
		expect(vitalsRefresh.memHistory[0]).toBeCloseTo(37.5);
		expect(vitalsRefresh.memHistory[1]).toBeCloseTo(50);
	});

	it('leaves a gap for a poll that carried no total', async () => {
		invoke.mockResolvedValueOnce(withMemory(16_000_000, 8_000_000));
		invoke.mockResolvedValueOnce(withMemory(0, 0));

		await vitalsRefresh.refresh();
		await vitalsRefresh.refresh();

		expect(vitalsRefresh.memHistory).toEqual([50, null]);
	});

	it('pushes nothing for a poll that failed outright', async () => {
		invoke.mockRejectedValueOnce('system_vitals failed');

		await vitalsRefresh.refresh();

		expect(vitalsRefresh.memHistory).toEqual([]);
		expect(vitalsRefresh.vitalsError).toBe('system_vitals failed');
	});

	it('keeps at most SPARK_HISTORY samples, dropping the oldest', async () => {
		invoke.mockResolvedValue(withMemory(16_000_000, 8_000_000));
		vitalsRefresh.memHistory = Array.from({ length: SPARK_HISTORY }, () => 10);

		await vitalsRefresh.refresh();

		expect(vitalsRefresh.memHistory).toHaveLength(SPARK_HISTORY);
		expect(vitalsRefresh.memHistory.at(-1)).toBeCloseTo(50);
		expect(vitalsRefresh.memHistory.at(0)).toBe(10);
	});
});
