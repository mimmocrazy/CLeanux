/**
 * Phase 43 — `processRefresh.svelte.ts` in isolation.
 *
 * `ProcessRefreshController` is Phase 43's extraction of the Applications listing/metrics
 * refresh (Phase 42's generation guard, Phase 31D's `silent` flag) and `terminate()` out of
 * `App.svelte`. `tests/phase-42/refresh-generation.test.ts` and `tests/phase-31d/App.test.ts`
 * already prove the same behaviour end-to-end through the DOM; this file exercises the
 * controller directly, without a rendered component.
 *
 * The controller is a module-level singleton, so `afterEach` stops its timer and each test
 * fully awaits its own `refresh()`/`terminate()` calls — no test leaves a pending generation or
 * a running interval for the next one to trip over.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupedProcess, ProcessListing, ProcessMetrics } from '../../src/lib/types';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { processRefresh } = await import('../../src/lib/stores/processRefresh.svelte');
const { toasts } = await import('../../src/lib/toasts.svelte');

/** `current_uid` is repurposed as an otherwise-meaningless marker so tests can tell two
 *  listings apart without needing a fully populated `AppGroup[]`. */
function listing(marker: number): ProcessListing {
	return {
		groups: [],
		current_uid: marker,
		has_inexact_memory: false,
		has_cpu_baseline: true,
		boot_time_epoch: 0,
		ticks_per_second: 100,
		system: null
	};
}

function metrics(processesTotal: number): ProcessMetrics {
	return {
		io: {},
		fds: {},
		has_io_baseline: true,
		processes_total: processesTotal,
		processes_measured: processesTotal
	};
}

function groupedProcess(pid: number): GroupedProcess {
	return {
		pid,
		ppid: 1,
		label: 'main',
		uid: 1000,
		start_time: 1234,
		memory_kilobytes: 1000,
		memory_exact: true,
		exe: '/usr/bin/example',
		cpu_percent: null,
		threads: 1
	};
}

beforeEach(() => {
	vi.useFakeTimers();
	invoke.mockReset();
	toasts.toasts = [];
});

afterEach(() => {
	processRefresh.stop();
	vi.useRealTimers();
});

describe('processRefresh (Phase 43): refresh()', () => {
	it('populates listing and metrics, toggling loading around the non-silent call', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') return Promise.resolve(listing(1));
			if (command === 'process_metrics') return Promise.resolve(metrics(5));
			return Promise.resolve(null);
		});

		const promise = processRefresh.refresh();
		expect(processRefresh.loading).toBe(true);
		await promise;

		expect(processRefresh.loading).toBe(false);
		expect(processRefresh.listing?.current_uid).toBe(1);
		expect(processRefresh.metrics?.processes_total).toBe(5);
	});

	it('a silent refresh never touches `loading`', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') return Promise.resolve(listing(2));
			if (command === 'process_metrics') return Promise.resolve(metrics(1));
			return Promise.resolve(null);
		});

		await processRefresh.refresh(true);

		expect(processRefresh.loading).toBe(false);
		expect(processRefresh.listing?.current_uid).toBe(2);
	});

	it('a metrics failure clears metrics without discarding the listing', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') return Promise.resolve(listing(3));
			if (command === 'process_metrics') return Promise.reject('proc unreadable');
			return Promise.resolve(null);
		});

		await processRefresh.refresh();

		expect(processRefresh.listing?.current_uid).toBe(3);
		expect(processRefresh.metrics).toBeNull();
	});

	it('a listing failure reports an error toast and still clears `loading`', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') return Promise.reject('proc read failed');
			if (command === 'process_metrics') return Promise.resolve(metrics(0));
			return Promise.resolve(null);
		});

		await processRefresh.refresh();

		expect(processRefresh.loading).toBe(false);
		expect(toasts.toasts.some((t) => t.type === 'error')).toBe(true);
	});

	it('a second silent tick is skipped while the first is still in flight — exactly one IPC pair', async () => {
		let callCount = 0;
		let resolveFirst: (value: ProcessListing) => void = () => {};
		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') {
				callCount += 1;
				return new Promise((resolve) => {
					resolveFirst = resolve;
				});
			}
			if (command === 'process_metrics') return Promise.resolve(metrics(0));
			return Promise.resolve(null);
		});

		const first = processRefresh.refresh(true);
		// A second tick arriving before the first resolves must not start a second call — it is
		// simply skipped, since the next real tick will try again.
		await processRefresh.refresh(true);
		expect(callCount).toBe(1);

		resolveFirst(listing(42));
		await first;
		expect(callCount).toBe(1);
		expect(processRefresh.listing?.current_uid).toBe(42);
	});

	it('a manual refresh requested during a silent tick queues instead of running in parallel, and runs exactly once', async () => {
		let callCount = 0;
		let resolveTick: (value: ProcessListing) => void = () => {};
		let resolveManual: (value: ProcessListing) => void = () => {};
		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') {
				callCount += 1;
				if (callCount === 1) {
					return new Promise((resolve) => {
						resolveTick = resolve;
					});
				}
				return new Promise((resolve) => {
					resolveManual = resolve;
				});
			}
			if (command === 'process_metrics') return Promise.resolve(metrics(0));
			return Promise.resolve(null);
		});

		const tick = processRefresh.refresh(true);

		// Two manual clicks while the tick is still in flight: coalesced into a single queued
		// run, never a parallel `list_applications` call.
		void processRefresh.refresh();
		void processRefresh.refresh();
		await vi.advanceTimersByTimeAsync(0);
		expect(callCount).toBe(1);

		resolveTick(listing(1));
		await vi.advanceTimersByTimeAsync(0);
		// The queued run starts as soon as the tick's own call finishes — `refresh()` awaits its
		// queued follow-up before returning, so `tick` itself has not resolved yet here.
		expect(callCount).toBe(2);

		resolveManual(listing(2));
		await tick;

		expect(callCount).toBe(2); // still exactly one follow-up call, not two
		expect(processRefresh.listing?.current_uid).toBe(2);
	});

	it('stop() discards a queued refresh and any in-flight response — nothing lands afterwards', async () => {
		let callCount = 0;
		let resolveTick: (value: ProcessListing) => void = () => {};
		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') {
				callCount += 1;
				return new Promise((resolve) => {
					resolveTick = resolve;
				});
			}
			if (command === 'process_metrics') return Promise.resolve(metrics(0));
			return Promise.resolve(null);
		});

		const tick = processRefresh.refresh(true);
		void processRefresh.refresh(); // queues behind the tick above

		processRefresh.stop(); // simulates unmount before the tick settles

		resolveTick(listing(999));
		await tick;

		// Neither the tick's own late response nor the queued manual refresh it would otherwise
		// have chained into runs or lands once stop() has already fired.
		expect(callCount).toBe(1);
		expect(processRefresh.listing?.current_uid).not.toBe(999);
	});
});

describe('processRefresh (Phase 43): stop() cannot free up a still-pending round trip', () => {
	it('an unmount/remount never opens a second IPC pair while the first is physically in flight', async () => {
		let listCallCount = 0;
		let metricsCallCount = 0;
		const listResolvers: Array<(value: ProcessListing) => void> = [];
		const metricsResolvers: Array<(value: ProcessMetrics) => void> = [];

		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') {
				listCallCount += 1;
				return new Promise((resolve) => {
					listResolvers.push(resolve);
				});
			}
			if (command === 'process_metrics') {
				metricsCallCount += 1;
				return new Promise((resolve) => {
					metricsResolvers.push(resolve);
				});
			}
			return Promise.resolve(null);
		});

		// 1. Start a refresh. Phase 51 made the pair concurrent, so both `list_applications`
		// and `process_metrics` — the first mount's own fetch — are issued together.
		const first = processRefresh.refresh();
		expect(listCallCount).toBe(1);
		expect(metricsCallCount).toBe(1);

		// 2. Simulate unmount.
		processRefresh.stop();

		// 3. Simulate a new mount's own `refresh()` call, fired immediately after unmount.
		const second = processRefresh.refresh();

		// 4. `stop()` must not have freed up the slot: still only the first pair outstanding.
		expect(listCallCount).toBe(1);
		expect(metricsCallCount).toBe(1);

		// 5. Resolve the first round trip completely — both halves of the pair.
		listResolvers[0](listing(501));
		metricsResolvers[0](metrics(1));
		await vi.advanceTimersByTimeAsync(0);

		// The first round trip's own response is discarded: `stop()`'s generation bump means it
		// can never land, even though it genuinely resolved.
		expect(processRefresh.listing?.current_uid).not.toBe(501);

		// 6. Only now — after the first round trip has genuinely settled — does the queued
		// second-mount refresh actually start, opening its own pair.
		expect(listCallCount).toBe(2);
		expect(metricsCallCount).toBe(2);
		await second;

		// 7. While the second round trip is in flight, a third call must not open a third
		// concurrent IPC pair — it queues exactly like the second one did.
		const third = processRefresh.refresh();
		expect(listCallCount).toBe(2);
		expect(metricsCallCount).toBe(2);

		listResolvers[1](listing(502));
		metricsResolvers[1](metrics(2));
		await vi.advanceTimersByTimeAsync(0);

		// 8. Only the most recent valid cycle's result lands in state.
		expect(processRefresh.listing?.current_uid).toBe(502);

		// The queued third call now finally runs, one pair after the other — never in parallel
		// with the second.
		expect(listCallCount).toBe(3);
		expect(metricsCallCount).toBe(3);
		listResolvers[2](listing(503));
		metricsResolvers[2](metrics(3));
		await Promise.all([first, third]);

		expect(processRefresh.listing?.current_uid).toBe(503);
		expect(listCallCount).toBe(3);
		expect(metricsCallCount).toBe(3);
	});
});

describe('processRefresh (Phase 43): reschedule()', () => {
	it('ticks silently on the configured interval', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') return Promise.resolve(listing(99));
			if (command === 'process_metrics') return Promise.resolve(metrics(0));
			return Promise.resolve(null);
		});

		processRefresh.reschedule(5, false);
		expect(invoke).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(5000);
		expect(processRefresh.listing?.current_uid).toBe(99);
		// A silent tick never touches `loading`.
		expect(processRefresh.loading).toBe(false);
	});

	it('never starts a timer while paused', async () => {
		processRefresh.reschedule(1, true);
		await vi.advanceTimersByTimeAsync(5000);
		expect(invoke).not.toHaveBeenCalled();
	});

	it('does not schedule when seconds is 0', async () => {
		processRefresh.reschedule(0, false);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(invoke).not.toHaveBeenCalled();
	});

	it('replaces a running timer rather than stacking a second one', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') return Promise.resolve(listing(1));
			return Promise.resolve(null);
		});

		processRefresh.reschedule(5, false);
		processRefresh.reschedule(10, false);

		await vi.advanceTimersByTimeAsync(5000);
		expect(invoke).not.toHaveBeenCalled(); // the original 5s timer was cleared, not fired

		await vi.advanceTimersByTimeAsync(5000); // total 10s since the second reschedule
		expect(invoke).toHaveBeenCalled();
	});
});

describe('processRefresh (Phase 43): terminate()', () => {
	it('signals each target individually, carrying its start time, then refreshes', async () => {
		const calls: unknown[] = [];
		invoke.mockImplementation((command: string, args?: unknown) => {
			if (command === 'terminate_process') {
				calls.push(args);
				return Promise.resolve(null);
			}
			if (command === 'list_applications') return Promise.resolve(listing(7));
			if (command === 'process_metrics') return Promise.resolve(metrics(0));
			return Promise.resolve(null);
		});

		await processRefresh.terminate([groupedProcess(111), groupedProcess(222)], true);

		expect(calls).toEqual([
			{ pid: 111, startTime: 1234, ownerUid: 1000, force: true },
			{ pid: 222, startTime: 1234, ownerUid: 1000, force: true }
		]);
		expect(processRefresh.listing?.current_uid).toBe(7);
		expect(toasts.toasts.some((t) => t.type === 'success')).toBe(true);
	});

	it('reports a partial failure as an error, not a success', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'terminate_process') return Promise.reject('not permitted');
			if (command === 'list_applications') return Promise.resolve(listing(8));
			if (command === 'process_metrics') return Promise.resolve(metrics(0));
			return Promise.resolve(null);
		});

		await processRefresh.terminate([groupedProcess(333)], false);

		expect(toasts.toasts.some((t) => t.type === 'error')).toBe(true);
		expect(toasts.toasts.some((t) => t.type === 'success')).toBe(false);
	});
});
