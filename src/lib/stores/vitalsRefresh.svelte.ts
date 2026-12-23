import { invoke } from '@tauri-apps/api/core';
import { pushSample, type SparkPoint } from '../sparkline';
import type { SystemVitals } from '../types';

/**
 * The dashboard's `system_vitals` polling: the reading itself, its derived chart/rate/peak/
 * totals history, and the concurrency guard around the IPC call that produces all of it.
 *
 * Phase 43 lifts this out of `HomeView.svelte`, for the same reason `processRefresh.svelte.ts`
 * lifted the Applications listing/metrics refresh out of `App.svelte`: `HomeView` is a component,
 * and component-local guard state only ever protects *one mount* of it. `pollVitals()` used to
 * hold `vitalsInFlight`/`vitalsFollowUpPending`/`vitalsGeneration` as plain fields on the
 * component instance — if `system_vitals` was pending, `HomeView` unmounted, and a new `HomeView`
 * mounted immediately, the new instance's fields started fresh at `vitalsInFlight = false` and
 * could send a second, genuinely concurrent `system_vitals` call. That is worse here than for the
 * process listing: `networkDownTotal`/`networkUpTotal`/`networkDownPeak` *accumulate*, so two
 * overlapping polls would not just show a stale reading, they would double-count real bytes into
 * the session totals. A module singleton — this class, instantiated once below — has no such
 * per-mount boundary: whichever `HomeView` is on screen reads the same shared state, and at most
 * one `system_vitals` call is ever physically in flight for the lifetime of the frontend process.
 */
/** `total - available` over `total`, or `null` when the reading carries no usable total. */
export function memoryUsedPercentOf(vitals: SystemVitals | null | undefined): number | null {
	const total = vitals?.summary?.memory_total_kilobytes ?? 0;
	const available = vitals?.summary?.memory_available_kilobytes ?? 0;
	if (!(total > 0)) return null;
	return (Math.max(0, total - available) / total) * 100;
}

class VitalsRefreshController {
	vitals = $state<SystemVitals | null>(null);
	vitalsError = $state<string | null>(null);

	/** When the reading on screen was taken. Only meaningful while paused, which is the one state
	 *  where a figure can be arbitrarily old and nothing else on the card would say so. */
	lastPolledAt = $state<Date | null>(null);

	/** Only real samples ever land here — a `null` overall percent is skipped, never plotted as
	 *  0, so the graph cannot draw a busy machine as idle. */
	cpuHistory = $state<number[]>([]);

	/**
	 * Throughput history for the two charts on the Network & Disk card.
	 *
	 * These carry `null` rather than skipping, which is the opposite of `cpuHistory` above and
	 * deliberate: `Sparkline` breaks its line at a `null` and reports how much of the window was
	 * never measured, so a poll that returned no rate shows as a gap in the trace instead of
	 * quietly shortening the window. The first poll has no baseline and lands here as a gap for
	 * exactly that reason.
	 */
	netDownHistory = $state<SparkPoint[]>([]);
	netUpHistory = $state<SparkPoint[]>([]);

	/**
	 * Phase 61C — memory in use, as a percentage of total, for the Home instrument strip.
	 *
	 * The same gap convention as the network series rather than `cpuHistory`'s skip: a poll
	 * whose summary carried no total has no percentage to give, and a gap says so where a
	 * shortened window would not. "In use" is `total - available`, the figure the Memory cell
	 * headlines, so the trace and the number above it can never disagree.
	 */
	memHistory = $state<SparkPoint[]>([]);

	/**
	 * Phase 61D.3 — disk throughput for the Home Disk card's mirror chart, read above the axis
	 * and write below. The network series' gap convention: `disk_io` is `null` until the backend
	 * has two readings to difference, and that first poll lands here as a gap, not a zero.
	 */
	diskReadHistory = $state<SparkPoint[]>([]);
	diskWriteHistory = $state<SparkPoint[]>([]);

	/**
	 * Accumulated client-side since there is no kernel counter for "since this tab was opened".
	 *
	 * `interval_seconds` is the *measured* gap between the two readings a rate was computed from,
	 * not the interval the timer was set to — so `rate × interval` reconstructs the byte delta
	 * exactly, and changing the polling rate mid-session does not distort the running total.
	 * Approximate only in that a poll that failed leaves its interval unaccounted for.
	 */
	networkDownTotal = $state(0);
	networkUpTotal = $state(0);

	/** A running max of the download rate, never reset — the header-aside's "Peak" figure. */
	networkDownPeak = $state(0);

	private static readonly CPU_HISTORY_LENGTH = 40;
	static readonly OPENING_GAP_MS = 1000;

	/**
	 * Phase 42's original guard, kept as a second, independent line of defense — see
	 * `processRefresh.svelte.ts`'s own doc comment for the full reasoning: with `inFlight` below
	 * tracking the real `Promise`, no two `runOnce()` calls can ever be concurrently in flight, so
	 * there is no reordering left for this counter to guard against under normal operation. It
	 * stays because a response is still only applied when it is current, the same defensive
	 * invariant `processRefresh` keeps rather than an assumption that nothing could ever change.
	 */
	private generation = 0;

	/**
	 * The `system_vitals` round trip currently in flight, or `null` when none is running.
	 * Tracking the real `Promise` — not a boolean — is what makes this safe across `HomeView`
	 * unmount/remount: nothing in this class ever forces it to a cleared "not busy" state while
	 * the real `invoke` call is still physically pending. Unlike `processRefresh`, there is no
	 * `stop()` here at all — `HomeView`'s own lifecycle cleanup only ever clears its own timer
	 * (see the effect in `HomeView.svelte`); the work this controller has already started is its
	 * own responsibility to finish, not something a component's unmount gets to cut short.
	 */
	private inFlight: Promise<void> | null = null;

	/**
	 * Set when a refresh is requested with `requireFollowUp: true` — the read right after
	 * `confirmDropPageCache` — while one is already in flight. Coalesces any number of such
	 * requests into a single follow-up poll, run once the in-flight one settles, never as a
	 * second `system_vitals` call running alongside it: exactly one follow-up, never two, never
	 * zero.
	 */
	private pendingFollowUp = false;

	/**
	 * Phase 64: rates need two readings, so the first one after a start can only show a dash for
	 * CPU, disk and network. Waiting a whole interval for the second left Home half empty for
	 * five seconds. It comes after `OPENING_GAP_MS` instead, while the start screen is still up.
	 *
	 * It takes the place of the first in the history rather than following it: the charts name
	 * their span as samples × interval, and a pair one second apart would make that untrue.
	 */
	private opening = false;

	/**
	 * `requireFollowUp` is for the read right after dropping the page cache: a plain interval
	 * tick (or a routine mount-time poll) colliding with one already running is just skipped —
	 * the next tick tries again on its own — but that read exists specifically to show what the
	 * drop just did, so it cannot be silently dropped the same way. When it collides, it queues a
	 * single guaranteed follow-up instead of running a second `system_vitals` call in parallel.
	 *
	 * A new `HomeView` mount calling `refresh()` while a previous mount's round trip is still
	 * pending lands here too: it queues behind that real `Promise` rather than racing a second
	 * IPC call against it, and renders from the shared state above once it lands.
	 */
	async refresh(options: { requireFollowUp?: boolean } = {}): Promise<void> {
		if (this.inFlight) {
			if (options.requireFollowUp) this.pendingFollowUp = true;
			return;
		}

		const run = this.runOnce();
		this.inFlight = run;
		try {
			await run;
		} finally {
			// Identity-safe cleanup, mirroring `processRefresh.svelte.ts`: only clear `inFlight`
			// if it still points at the round trip that just settled.
			if (this.inFlight === run) this.inFlight = null;
		}

		if (this.pendingFollowUp) {
			this.pendingFollowUp = false;
			await this.refresh();
		}
	}

	/** One `system_vitals` round trip: the reading, and every derived figure built from it. */
	private async runOnce(): Promise<void> {
		const generation = ++this.generation;
		try {
			const next = await invoke<SystemVitals>('system_vitals');
			if (generation !== this.generation) return;

			if (this.opening) {
				this.opening = false;
				this.memHistory = [];
				this.netDownHistory = [];
				this.netUpHistory = [];
				this.diskReadHistory = [];
				this.diskWriteHistory = [];
			} else if (this.vitals === null && next?.has_baseline === false) {
				this.opening = true;
				setTimeout(() => {
					if (this.opening) void this.refresh();
				}, VitalsRefreshController.OPENING_GAP_MS);
			}

			this.vitals = next;
			this.vitalsError = null;
			this.lastPolledAt = new Date();

			if (next?.cpu_overall_percent !== null && next?.cpu_overall_percent !== undefined) {
				this.cpuHistory = [...this.cpuHistory, next.cpu_overall_percent].slice(
					-VitalsRefreshController.CPU_HISTORY_LENGTH
				);
			}

			// A poll with no rate pushes `null`, not nothing: the chart's window is a window in
			// *time*, and dropping the sample would slide older readings rightwards as though
			// they had just been taken.
			this.netDownHistory = pushSample(
				this.netDownHistory,
				next?.network?.down_bytes_per_second ?? null
			);
			this.netUpHistory = pushSample(this.netUpHistory, next?.network?.up_bytes_per_second ?? null);
			this.memHistory = pushSample(this.memHistory, memoryUsedPercentOf(next));
			this.diskReadHistory = pushSample(
				this.diskReadHistory,
				next?.disk_io?.read_bytes_per_second ?? null
			);
			this.diskWriteHistory = pushSample(
				this.diskWriteHistory,
				next?.disk_io?.write_bytes_per_second ?? null
			);

			if (next?.network) {
				this.networkDownTotal +=
					next.network.down_bytes_per_second * next.network.interval_seconds;
				this.networkUpTotal += next.network.up_bytes_per_second * next.network.interval_seconds;
				this.networkDownPeak = Math.max(this.networkDownPeak, next.network.down_bytes_per_second);
			}
		} catch (cause) {
			if (generation === this.generation) this.vitalsError = String(cause);
		}
	}
}

export const vitalsRefresh = new VitalsRefreshController();
