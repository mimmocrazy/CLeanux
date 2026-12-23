/**
 * Phase 42/43 — `HomeView.svelte::pollVitals()` never runs two IPC round trips at once.
 *
 * Phase 42 gave `pollVitals()` a generation guard: each call captures it at the start, and a
 * response is applied only if that generation is still current when it arrives — closing the
 * case where a slower older call's response lands *after* a faster newer one and overwrites
 * `vitals`/the network totals with stale data. That alone never stopped `onMount`'s own call,
 * the `$effect`'s `setInterval` tick, and the post-`drop_page_cache` refresh from being
 * outstanding *on the wire* at the same time — worse here than the equivalent guard on
 * `App.svelte::refresh()`, because `networkDownTotal`/`networkUpTotal`/`networkDownPeak`
 * *accumulate* rather than merely display: two overlapping polls would not just show a stale
 * reading, they would double-count real bytes into the running session totals.
 *
 * Phase 43 closes that: `pollVitals()` now allows at most one `system_vitals` call in flight.
 * A plain timer tick colliding with one already running is simply skipped — the next tick tries
 * again on its own. The refresh `confirmDropPageCache()` fires right after dropping the page
 * cache exists specifically to show what that action did, so it cannot be silently skipped the
 * same way — it queues a single guaranteed follow-up instead, run once the in-flight poll
 * settles. See `src/lib/HomeView.svelte`.
 */
import { render, waitFor } from '@testing-library/svelte';
import { fireEvent, screen } from '@testing-library/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { vitalsRefresh } from '../../src/lib/stores/vitalsRefresh.svelte';
import type { SystemVitals } from '../../src/lib/types';
import { figureFor } from '../phase-61d3/homeQueries';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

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

/** A network reading that is easy to recognise in `formatBytes`' output: 3000 B/s → "2.9 kB". */
function netSample(down: number, up: number): SystemVitals {
	return vitalsSample({
		network: { down_bytes_per_second: down, up_bytes_per_second: up, interval_seconds: 1 }
	});
}

/** Whatever the card currently says, whitespace-normalised. */
function cardText(container: HTMLElement, selector: string): string {
	return (container.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Flushes pending microtasks and any due fake timers, without advancing the fake clock. */
async function settle() {
	await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
	resetScanStores();
	vi.useFakeTimers();
	invoke.mockReset();
	// `vitalsRefresh` (Phase 43) is a module singleton, shared across every `HomeView` mount in
	// this file the way it would be across real remounts in the running app — reset its state so
	// each test starts from the same clean slate a fresh launch would, instead of carrying over
	// the previous test's accumulated totals/history/peak.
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

afterEach(() => {
	vi.useRealTimers();
});

describe('HomeView (Phase 42/43): pollVitals() never overlaps, and never applies a superseded response', () => {
	it('a timer tick colliding with an in-flight poll is skipped, and totals never double-count once each poll actually runs', async () => {
		let systemVitalsCallCount = 0;
		let resolveOnMount: (value: SystemVitals) => void = () => {};
		let resolveSecondPoll: (value: SystemVitals) => void = () => {};

		invoke.mockImplementation((command: string) => {
			if (command === 'system_vitals') {
				systemVitalsCallCount += 1;
				// Call 1: onMount's own immediate poll — held pending so the timer ticks below
				// collide with it while it is still the only call outstanding.
				if (systemVitalsCallCount === 1) {
					return new Promise<SystemVitals>((resolve) => {
						resolveOnMount = resolve;
					});
				}
				// Call 2: the first tick that actually runs, once call 1 has settled.
				if (systemVitalsCallCount === 2) {
					return new Promise<SystemVitals>((resolve) => {
						resolveSecondPoll = resolve;
					});
				}
				return Promise.resolve(netSample(3000, 100));
			}
			if (command === 'list_filesystems') return Promise.resolve([]);
			return Promise.resolve(null);
		});

		const { container } = render(HomeView, { props: { pollMs: 1000 } });
		await settle();
		expect(systemVitalsCallCount).toBe(1);

		// Two ticks fire while call 1 is still in flight — both must be skipped, not queued and
		// not run in parallel: the guard only ever allows one `system_vitals` call outstanding.
		await vi.advanceTimersByTimeAsync(1000);
		expect(systemVitalsCallCount).toBe(1);
		await vi.advanceTimersByTimeAsync(1000);
		expect(systemVitalsCallCount).toBe(1);

		// Call 1 finally resolves — this is the only sample so far, so it is the only one applied.
		resolveOnMount(netSample(3000, 100));
		await settle();
		// Phase 61D.3: the totals are the network card's composition key.
		expect(figureFor(container, 'network', 'Downloaded')).toBe('2.9 kB');
		expect(figureFor(container, 'network', 'Uploaded')).toBe('100 B');
		expect(cardText(container, 'article[data-metric=network] .plot')).toContain('last 1 readings');

		// Now that nothing is in flight, the next tick actually starts a second call.
		await vi.advanceTimersByTimeAsync(1000);
		expect(systemVitalsCallCount).toBe(2);

		// A further tick arriving while call 2 is in flight is skipped exactly like before.
		await vi.advanceTimersByTimeAsync(1000);
		expect(systemVitalsCallCount).toBe(2);

		resolveSecondPoll(netSample(3000, 100));
		await settle();

		// Two non-overlapping polls, each with a 3000/100 byte-per-second reading: the totals
		// accumulate to exactly double, never more — a double-count from an overlap would show up
		// here as a total from three or four samples instead of two.
		await waitFor(() => expect(figureFor(container, 'network', 'Downloaded')).toBe('5.9 kB'));
		expect(figureFor(container, 'network', 'Uploaded')).toBe('200 B');
		expect(cardText(container, 'article[data-metric=network] .plot')).toContain('last 2 readings');
	});

	it('the refresh queued after dropping the page cache runs exactly once, after the poll already in flight', async () => {
		let systemVitalsCallCount = 0;
		let resolveOnMount: (value: SystemVitals) => void = () => {};
		let resolveTick: (value: SystemVitals) => void = () => {};
		let resolveFollowUp: (value: SystemVitals) => void = () => {};

		invoke.mockImplementation((command: string) => {
			if (command === 'system_vitals') {
				systemVitalsCallCount += 1;
				if (systemVitalsCallCount === 1) {
					return new Promise<SystemVitals>((resolve) => {
						resolveOnMount = resolve;
					});
				}
				if (systemVitalsCallCount === 2) {
					return new Promise<SystemVitals>((resolve) => {
						resolveTick = resolve;
					});
				}
				return new Promise<SystemVitals>((resolve) => {
					resolveFollowUp = resolve;
				});
			}
			if (command === 'drop_page_cache') return Promise.resolve('Freed 2.1 GB of page cache.');
			if (command === 'list_filesystems') return Promise.resolve([]);
			return Promise.resolve(null);
		});

		const { container } = render(HomeView, { props: { pollMs: 1000 } });
		await settle();
		resolveOnMount(netSample(0, 0));
		await settle();
		await screen.findByText('42%');
		expect(systemVitalsCallCount).toBe(1);

		// A tick starts a second poll and is held pending — this is the poll that will still be
		// in flight when the page cache is dropped below.
		await vi.advanceTimersByTimeAsync(1000);
		expect(systemVitalsCallCount).toBe(2);

		await fireEvent.click(screen.getByRole('button', { name: 'Drop cache…' }));
		await screen.findByRole('heading', { name: 'Clear the RAM page cache?' });
		await fireEvent.click(screen.getByRole('button', { name: 'Clear cache' }));
		await settle();

		// drop_page_cache has resolved and confirmDropPageCache's own pollVitals(true) has run —
		// but the tick from above is still in flight, so this must have queued rather than
		// started a third parallel call.
		expect(invoke).toHaveBeenCalledWith('drop_page_cache');
		expect(systemVitalsCallCount).toBe(2);

		// The in-flight tick resolves — its own trailing logic now sees the queued follow-up and
		// runs it, exactly once.
		resolveTick(netSample(1000, 1000));
		await settle();
		expect(systemVitalsCallCount).toBe(3);

		resolveFollowUp(netSample(2000, 2000));
		await settle();

		await waitFor(() =>
			expect(cardText(container, 'article[data-metric=network] .reading')).toContain('2.0 kB/s')
		);
		// Exactly one follow-up ran — a second one would have bumped the call count to 4.
		expect(systemVitalsCallCount).toBe(3);
	});

	it('after unmount, no pending poll or timer tick updates state or calls system_vitals again', async () => {
		let systemVitalsCallCount = 0;
		let resolveOnMount: (value: SystemVitals) => void = () => {};

		invoke.mockImplementation((command: string) => {
			if (command === 'system_vitals') {
				systemVitalsCallCount += 1;
				return new Promise<SystemVitals>((resolve) => {
					resolveOnMount = resolve;
				});
			}
			if (command === 'list_filesystems') return Promise.resolve([]);
			return Promise.resolve(null);
		});

		const { unmount } = render(HomeView, { props: { pollMs: 1000 } });
		await settle();
		expect(systemVitalsCallCount).toBe(1);

		unmount();

		// The `$effect`'s cleanup clears the timer on unmount — ticks that would otherwise have
		// fired must not start any further `system_vitals` calls.
		await vi.advanceTimersByTimeAsync(5000);
		expect(systemVitalsCallCount).toBe(1);

		// The poll that was in flight at unmount time resolving afterwards must not throw, and
		// must not start the follow-up chain either.
		expect(() => resolveOnMount(netSample(90_000, 90_000))).not.toThrow();
		await expect(settle()).resolves.toBeUndefined();
		expect(systemVitalsCallCount).toBe(1);
	});
});

describe('HomeView (Phase 43): vitalsRefresh survives an unmount/remount as one shared resource', () => {
	it('a new mount reuses a still-pending poll instead of opening a second system_vitals call, and renders the shared result once it lands', async () => {
		let systemVitalsCallCount = 0;
		let resolveFirst: (value: SystemVitals) => void = () => {};

		invoke.mockImplementation((command: string) => {
			if (command === 'system_vitals') {
				systemVitalsCallCount += 1;
				if (systemVitalsCallCount === 1) {
					return new Promise<SystemVitals>((resolve) => {
						resolveFirst = resolve;
					});
				}
				return Promise.resolve(netSample(3000, 100));
			}
			if (command === 'list_filesystems') return Promise.resolve([]);
			return Promise.resolve(null);
		});

		const first = render(HomeView, { props: { pollMs: 5000 } });
		await settle();
		expect(systemVitalsCallCount).toBe(1);

		// Unmount before the first poll ever resolves — the round trip it started is still
		// physically pending on the shared controller.
		first.unmount();

		// A new HomeView mounts immediately, before the first poll has settled.
		const second = render(HomeView, { props: { pollMs: 5000 } });
		await settle();

		// The new mount's own onMount poll must not open a second, concurrent `system_vitals`
		// call — it reuses the one already in flight instead.
		expect(systemVitalsCallCount).toBe(1);

		// The original round trip finally resolves.
		resolveFirst(netSample(3000, 100));
		await settle();

		// The new HomeView renders from the shared state that poll produced — proving the shared
		// controller, not a per-component copy, is what fed it.
		await waitFor(() =>
			expect(cardText(second.container, 'article[data-metric=network] .reading')).toContain('2.9 kB/s')
		);

		// No second poll has started yet — the timer's normal interval hasn't elapsed.
		expect(systemVitalsCallCount).toBe(1);

		// The timer eventually ticks and the now genuinely idle controller starts a fresh poll —
		// proving the earlier reuse didn't wedge future polling.
		await vi.advanceTimersByTimeAsync(5000);
		expect(systemVitalsCallCount).toBe(2);

		second.unmount();
	});

	it('a follow-up requested just before unmount still runs exactly once, with no duplicate IPC', async () => {
		let systemVitalsCallCount = 0;
		let resolveOnMount: (value: SystemVitals) => void = () => {};
		let resolveTick: (value: SystemVitals) => void = () => {};
		let resolveFollowUp: (value: SystemVitals) => void = () => {};

		invoke.mockImplementation((command: string) => {
			if (command === 'system_vitals') {
				systemVitalsCallCount += 1;
				if (systemVitalsCallCount === 1) {
					return new Promise<SystemVitals>((resolve) => {
						resolveOnMount = resolve;
					});
				}
				if (systemVitalsCallCount === 2) {
					return new Promise<SystemVitals>((resolve) => {
						resolveTick = resolve;
					});
				}
				return new Promise<SystemVitals>((resolve) => {
					resolveFollowUp = resolve;
				});
			}
			if (command === 'drop_page_cache') return Promise.resolve('Freed 1.0 GB of page cache.');
			if (command === 'list_filesystems') return Promise.resolve([]);
			return Promise.resolve(null);
		});

		const { unmount } = render(HomeView, { props: { pollMs: 1000 } });
		await settle();
		resolveOnMount(netSample(0, 0));
		await settle();
		expect(systemVitalsCallCount).toBe(1);

		// A tick starts a second poll and is held pending — this is the one still in flight when
		// the page cache is dropped below.
		await vi.advanceTimersByTimeAsync(1000);
		expect(systemVitalsCallCount).toBe(2);

		await fireEvent.click(screen.getByRole('button', { name: 'Drop cache…' }));
		await screen.findByRole('heading', { name: 'Clear the RAM page cache?' });
		await fireEvent.click(screen.getByRole('button', { name: 'Clear cache' }));
		await settle();

		// The queued follow-up this requests lives on `vitalsRefresh`, not on this component
		// instance — unmounting right after requesting it must not lose it, and the tick still in
		// flight must not be duplicated by the unmount either.
		unmount();
		expect(systemVitalsCallCount).toBe(2);

		resolveTick(netSample(1000, 1000));
		await settle();

		// The queued follow-up now runs — exactly once — even though the component that requested
		// it is already gone.
		expect(systemVitalsCallCount).toBe(3);

		expect(() => resolveFollowUp(netSample(2000, 2000))).not.toThrow();
		await expect(settle()).resolves.toBeUndefined();

		// No invisible chain: nothing beyond the one guaranteed follow-up ever ran.
		expect(systemVitalsCallCount).toBe(3);
	});
});
