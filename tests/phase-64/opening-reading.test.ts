/**
 * Phase 64, fifth pass — Home opens with its figures in place.
 *
 * CPU, disk and network are rates, so they need two readings. The second used to wait for a whole
 * polling interval; it now follows the first after a second, behind the start screen.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const summary = { memory_total_kilobytes: 100, memory_available_kilobytes: 40 };
const first = { summary, has_baseline: false, cpu_overall_percent: null, network: null, disk_io: null };
const second = {
	summary,
	has_baseline: true,
	cpu_overall_percent: 12,
	network: { down_bytes_per_second: 500, up_bytes_per_second: 20, interval_seconds: 1 },
	disk_io: { read_bytes_per_second: 7, write_bytes_per_second: 3, interval_seconds: 1 }
};

/** The controller is one per process, so each test loads its own. */
async function fresh() {
	vi.resetModules();
	return (await import('../../src/lib/stores/vitalsRefresh.svelte')).vitalsRefresh;
}

beforeEach(() => {
	vi.useFakeTimers();
	invoke.mockReset();
});
afterEach(() => vi.useRealTimers());

it('takes the second reading a second after the first, once', async () => {
	invoke.mockResolvedValueOnce(first).mockResolvedValue(second);
	const store = await fresh();
	await store.refresh();
	await vi.advanceTimersByTimeAsync(999);
	expect(invoke).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(1);
	expect(invoke).toHaveBeenCalledTimes(2);
	expect(store.vitals?.cpu_overall_percent).toBe(12);
	await vi.advanceTimersByTimeAsync(60_000);
	expect(invoke).toHaveBeenCalledTimes(2);
});

it('starts the charts from the second, so their span stays samples times interval', async () => {
	invoke.mockResolvedValueOnce(first).mockResolvedValue(second);
	const store = await fresh();
	await store.refresh();
	expect(store.netDownHistory).toEqual([null]);
	await vi.advanceTimersByTimeAsync(1000);
	expect(store.netDownHistory).toEqual([500]);
	expect(store.netUpHistory).toEqual([20]);
	expect(store.diskReadHistory).toEqual([7]);
	expect(store.diskWriteHistory).toEqual([3]);
	expect(store.memHistory).toEqual([60]);
	expect(store.cpuHistory).toEqual([12]);
	expect(store.networkDownTotal).toBe(500);
	await store.refresh();
	expect(store.netDownHistory).toEqual([500, 500]);
});

it('does not ask twice when an ordinary reading got there first', async () => {
	invoke.mockResolvedValueOnce(first).mockResolvedValue(second);
	const store = await fresh();
	await store.refresh();
	await store.refresh();
	await vi.advanceTimersByTimeAsync(5000);
	expect(invoke).toHaveBeenCalledTimes(2);
	expect(store.netDownHistory).toEqual([500]);
});

it('adds nothing when the first reading already has its rates', async () => {
	invoke.mockResolvedValue(second);
	const store = await fresh();
	await store.refresh();
	await vi.advanceTimersByTimeAsync(5000);
	expect(invoke).toHaveBeenCalledTimes(1);
});
