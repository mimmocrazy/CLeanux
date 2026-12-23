/**
 * Phase 43 — `vitalsRefresh.svelte.ts` in isolation.
 *
 * `VitalsRefreshController` is Phase 43's extraction of `HomeView.svelte`'s `pollVitals()` (Phase
 * 42's overlap guard, the coalesced post-`drop_page_cache` follow-up, and the chart/rate/peak/
 * totals bookkeeping) into a module singleton. `tests/phase-42/poll-vitals-generation.test.ts`
 * already proves the same behaviour end-to-end through `HomeView`'s DOM, including the Phase 43
 * unmount/remount cases; this file exercises the controller directly, without a rendered
 * component, and checks the derived numbers (totals/history/peak) it produces.
 *
 * The controller is a module-level singleton with no `stop()` (see its own doc comment: unmount
 * only ever clears a component's own timer, never the shared in-flight state) — every test here
 * fully awaits its own `refresh()` calls, so no test leaves a pending round trip for the next one
 * to trip over. `beforeEach` still resets the plain `$state` fields directly, the same way
 * `tests/phase-42/poll-vitals-generation.test.ts` does, since nothing else would reset them
 * between tests in this file.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
		temperature: { label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null },
		temperatures: [{ label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null }],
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

/** A network reading with an easy-to-check byte-per-second figure and interval. */
function netSample(down: number, up: number, intervalSeconds = 1): SystemVitals {
	return vitalsSample({
		network: { down_bytes_per_second: down, up_bytes_per_second: up, interval_seconds: intervalSeconds }
	});
}

beforeEach(() => {
	vi.useFakeTimers();
	invoke.mockReset();
	// Plain `$state` reset — mirrors `tests/phase-42/poll-vitals-generation.test.ts`'s own
	// `beforeEach`: this is a module singleton and nothing else clears it between tests.
	vitalsRefresh.vitals = null;
	vitalsRefresh.vitalsError = null;
	vitalsRefresh.lastPolledAt = null;
	vitalsRefresh.cpuHistory = [];
	vitalsRefresh.netDownHistory = [];
	vitalsRefresh.netUpHistory = [];
	vitalsRefresh.networkDownTotal = 0;
	vitalsRefresh.networkUpTotal = 0;
	vitalsRefresh.networkDownPeak = 0;
});

describe('vitalsRefresh (Phase 43): refresh()', () => {
	it('populates vitals, lastPolledAt and cpuHistory from a successful poll', async () => {
		invoke.mockResolvedValue(vitalsSample({ cpu_overall_percent: 17 }));

		await vitalsRefresh.refresh();

		expect(vitalsRefresh.vitals?.cpu_overall_percent).toBe(17);
		expect(vitalsRefresh.vitalsError).toBeNull();
		expect(vitalsRefresh.lastPolledAt).not.toBeNull();
		expect(vitalsRefresh.cpuHistory).toEqual([17]);
	});

	it('a failed poll reports an error and leaves the previous vitals reading untouched', async () => {
		invoke.mockResolvedValueOnce(vitalsSample({ cpu_overall_percent: 5 }));
		await vitalsRefresh.refresh();

		invoke.mockRejectedValueOnce('system_vitals unreadable');
		await vitalsRefresh.refresh();

		expect(vitalsRefresh.vitalsError).toBe('system_vitals unreadable');
		expect(vitalsRefresh.vitals?.cpu_overall_percent).toBe(5);
	});

	it('a second ordinary refresh colliding with an in-flight one is skipped — exactly one IPC call', async () => {
		let callCount = 0;
		let resolveFirst: (value: SystemVitals) => void = () => {};
		invoke.mockImplementation(() => {
			callCount += 1;
			return new Promise<SystemVitals>((resolve) => {
				resolveFirst = resolve;
			});
		});

		const first = vitalsRefresh.refresh();
		// A plain tick (or a second mount's own onMount poll) colliding with the one above must
		// not start a second call — it is simply skipped, the same way a timer tick is.
		await vitalsRefresh.refresh();
		expect(callCount).toBe(1);

		resolveFirst(netSample(3000, 100));
		await first;
		expect(callCount).toBe(1);
		expect(vitalsRefresh.vitals?.network?.down_bytes_per_second).toBe(3000);
	});

	it('requireFollowUp does not start a parallel call — it queues behind the in-flight one', async () => {
		let callCount = 0;
		let resolveOrdinary: (value: SystemVitals) => void = () => {};
		let resolveFollowUp: (value: SystemVitals) => void = () => {};
		invoke.mockImplementation(() => {
			callCount += 1;
			if (callCount === 1) {
				return new Promise<SystemVitals>((resolve) => {
					resolveOrdinary = resolve;
				});
			}
			return new Promise<SystemVitals>((resolve) => {
				resolveFollowUp = resolve;
			});
		});

		const ordinary = vitalsRefresh.refresh();
		// The post-`drop_page_cache` read collides with the poll already in flight — it must queue
		// a single guaranteed follow-up, never open a second `system_vitals` call in parallel.
		void vitalsRefresh.refresh({ requireFollowUp: true });
		expect(callCount).toBe(1);

		resolveOrdinary(netSample(1000, 1000));
		await vi.advanceTimersByTimeAsync(0);
		// The follow-up starts only once the in-flight call has genuinely settled.
		expect(callCount).toBe(2);

		resolveFollowUp(netSample(2000, 2000));
		await ordinary;

		expect(callCount).toBe(2); // exactly one follow-up, never two
		expect(vitalsRefresh.vitals?.network?.down_bytes_per_second).toBe(2000);
	});

	it('resolving the in-flight call triggers exactly one follow-up even with multiple requireFollowUp requests queued', async () => {
		let callCount = 0;
		let resolveOrdinary: (value: SystemVitals) => void = () => {};
		let resolveFollowUp: (value: SystemVitals) => void = () => {};
		invoke.mockImplementation(() => {
			callCount += 1;
			if (callCount === 1) {
				return new Promise<SystemVitals>((resolve) => {
					resolveOrdinary = resolve;
				});
			}
			return new Promise<SystemVitals>((resolve) => {
				resolveFollowUp = resolve;
			});
		});

		const ordinary = vitalsRefresh.refresh();
		// Several requests collide while the same call is in flight — coalesced into one.
		void vitalsRefresh.refresh({ requireFollowUp: true });
		void vitalsRefresh.refresh({ requireFollowUp: true });
		void vitalsRefresh.refresh();

		resolveOrdinary(netSample(500, 500));
		await vi.advanceTimersByTimeAsync(0);
		expect(callCount).toBe(2); // one follow-up, not three

		resolveFollowUp(netSample(600, 600));
		await ordinary;
		expect(callCount).toBe(2);
	});
});

describe('vitalsRefresh (Phase 43): totals/history/peak never double-count across overlapping calls', () => {
	it('two non-overlapping polls accumulate totals to exactly double, and track peak correctly', async () => {
		let callCount = 0;
		let resolveFirst: (value: SystemVitals) => void = () => {};
		let resolveSecond: (value: SystemVitals) => void = () => {};
		invoke.mockImplementation(() => {
			callCount += 1;
			if (callCount === 1) {
				return new Promise<SystemVitals>((resolve) => {
					resolveFirst = resolve;
				});
			}
			return new Promise<SystemVitals>((resolve) => {
				resolveSecond = resolve;
			});
		});

		const first = vitalsRefresh.refresh();
		// A colliding call while the first is in flight must not double-start a round trip that
		// would double-count bytes once both resolve.
		void vitalsRefresh.refresh();
		expect(callCount).toBe(1);

		resolveFirst(netSample(3000, 100));
		await first;

		expect(vitalsRefresh.networkDownTotal).toBe(3000);
		expect(vitalsRefresh.networkUpTotal).toBe(100);
		expect(vitalsRefresh.networkDownPeak).toBe(3000);
		expect(vitalsRefresh.netDownHistory).toHaveLength(1);

		const second = vitalsRefresh.refresh();
		expect(callCount).toBe(2);
		resolveSecond(netSample(1000, 400));
		await second;

		// Two non-overlapping polls: 3000+1000 down, 100+400 up — never more, which is what an
		// overlap-induced double-count would produce.
		expect(vitalsRefresh.networkDownTotal).toBe(4000);
		expect(vitalsRefresh.networkUpTotal).toBe(500);
		// The peak tracks the higher of the two readings, not the most recent one.
		expect(vitalsRefresh.networkDownPeak).toBe(3000);
		expect(vitalsRefresh.netDownHistory).toHaveLength(2);
	});

	it('interval_seconds scales the byte delta, not just the raw rate', async () => {
		invoke.mockResolvedValueOnce(netSample(1000, 1000, 3));
		await vitalsRefresh.refresh();

		expect(vitalsRefresh.networkDownTotal).toBe(3000);
		expect(vitalsRefresh.networkUpTotal).toBe(3000);
	});

	it('a poll with no network reading leaves totals/peak unchanged but still gaps the chart history', async () => {
		invoke.mockResolvedValueOnce(netSample(2000, 200));
		await vitalsRefresh.refresh();
		expect(vitalsRefresh.networkDownTotal).toBe(2000);

		invoke.mockResolvedValueOnce(vitalsSample({ network: null }));
		await vitalsRefresh.refresh();

		expect(vitalsRefresh.networkDownTotal).toBe(2000); // unchanged — nothing to add
		expect(vitalsRefresh.networkDownPeak).toBe(2000);
		expect(vitalsRefresh.netDownHistory).toHaveLength(2); // still recorded, as a gap
	});

	it('a null cpu_overall_percent is skipped, never plotted as 0', async () => {
		invoke.mockResolvedValueOnce(vitalsSample({ cpu_overall_percent: 30 }));
		await vitalsRefresh.refresh();

		invoke.mockResolvedValueOnce(vitalsSample({ cpu_overall_percent: null }));
		await vitalsRefresh.refresh();

		expect(vitalsRefresh.cpuHistory).toEqual([30]);
	});
});
