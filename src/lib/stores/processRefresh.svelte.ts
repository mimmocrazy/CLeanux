import { t } from '../i18n/index.svelte';
import { plural } from '../sentence';
import { tb } from '../i18n/backend';
import { invoke } from '@tauri-apps/api/core';
import { toasts } from '../toasts.svelte';
import { appHistory } from './appHistory.svelte';
import type { GroupedProcess, ProcessListing, ProcessMetrics } from '../types';

/**
 * The Applications live-process listing: its periodic refresh, and terminating processes from
 * it.
 *
 * Phase 43 lifts this out of `App.svelte` as part of turning the root component into a pure
 * composition root — behavior is unchanged from what was previously component-local state and
 * the `refresh`/`rescheduleRefresh`/`terminate` functions.
 *
 * `reschedule` takes `paused` as a parameter rather than reading `dialogOpen` itself: whether the
 * confirmation dialog is open is view state the composition root owns, and this controller has
 * no business knowing about dialogs — it only needs to know whether to tick.
 */
class ProcessRefreshController {
	listing = $state<ProcessListing | null>(null);
	metrics = $state<ProcessMetrics | null>(null);
	loading = $state(false);
	/** When `listing` was last replaced by a successful reading; the header's "updated" time. */
	updatedAt = $state<Date | null>(null);

	/**
	 * Phase 42. The auto-refresh timer and a manual "Refresh" click can both call `refresh()`,
	 * and nothing stopped a second call from starting before the first's two `invoke`s settled
	 * — the IPC round trip has no ordering guarantee, so a slower older call's response could
	 * land *after* a faster newer one and overwrite `listing`/`metrics` with stale data. Each
	 * call captures the generation counter it incremented; a response is only applied if that
	 * generation is still current when it arrives, so a superseded call's result is dropped
	 * rather than applied — the call that started later always wins, regardless of which
	 * `invoke` actually resolves first.
	 *
	 * Phase 43 fix: this alone only ever discarded a *stale response*. It never stopped two
	 * `list_applications`/`process_metrics` pairs from being in flight on the wire at once —
	 * and `process_metrics` samples stateful rate counters (disk I/O, per-process CPU) on the
	 * backend that assume requests arrive in order. `inFlight`/`pendingManualRefresh` below are
	 * the actual concurrency guard; the generation counter stays as a second, independent
	 * defense against stale responses and post-unmount writes.
	 *
	 * Round 2: `inFlight` used to be a boolean, and `stop()` unconditionally cleared it. That
	 * was itself unsound — this controller is a module singleton that outlives any one mount,
	 * so `stop()` runs on unmount while the real `invoke` calls from the just-unmounted
	 * instance's round trip may still be physically pending. Forcing the boolean to `false`
	 * there made a rapid remount believe nothing was running and send a second, genuinely
	 * concurrent `list_applications`/`process_metrics` pair — exactly the overlap this guard
	 * exists to prevent, just moved from "no guard" to "a guard `stop()` can defeat". `inFlight`
	 * now holds the real `Promise` for the round trip in progress (or `null`), and `stop()`
	 * never touches it: only the round trip's own `finally`, once it actually settles, clears
	 * it — and only if it is still the one stored here (see the identity check in `refresh()`).
	 */
	private generation = 0;
	private timer: ReturnType<typeof setInterval> | null = null;

	/**
	 * The `list_applications` + `process_metrics` round trip currently in flight, or `null` when
	 * none is running. Tracking the real `Promise` — not a boolean — is what makes `stop()` safe:
	 * it can invalidate this controller's *results* (via `generation`) without being able to lie
	 * about whether an IPC pair is still physically on the wire.
	 */
	private inFlight: Promise<void> | null = null;

	/**
	 * Set when a manual refresh is requested while one is already in flight. Coalesces any
	 * number of such requests into a single follow-up call, run once the in-flight one settles
	 * — never as a second call running in parallel with it.
	 */
	private pendingManualRefresh = false;

	/**
	 * `silent` is Phase 31D: the periodic auto-refresh timer (`reschedule` below) used to call
	 * this exact function, toggling the same `loading` flag the manual "Refresh" button's
	 * spinner/disabled state reads — so every background tick flashed the button and, through
	 * it, the toolbar. A silent call still replaces `listing`/`metrics` in place, it just never
	 * touches `loading`, so a tick updates the table without the button reacting at all.
	 *
	 * Phase 43: at most one round trip is ever in flight — checked against the real `Promise` in
	 * `inFlight`, not a boolean a lifecycle method could reset out from under it. A silent
	 * (timer) call arriving while one is already running is simply skipped — the next tick will
	 * try again. A manual call (`silent = false`) instead queues itself via `pendingManualRefresh`
	 * and returns immediately; the queued run fires right after the in-flight one settles, see
	 * the bottom of this method.
	 *
	 * A new mount calling `refresh()` while the previous mount's round trip is still pending
	 * lands here too — it queues behind that real `Promise` exactly like a manual click would,
	 * rather than racing a second IPC pair against it. The new mount's own data arrives one
	 * round trip later than it would if nothing had been in flight; that wait is the price of
	 * never letting two samples of the same stateful backend counters overlap.
	 */
	async refresh(silent = false): Promise<void> {
		if (this.inFlight) {
			if (!silent) this.pendingManualRefresh = true;
			return;
		}

		const run = this.runOnce(silent);
		this.inFlight = run;
		try {
			await run;
		} finally {
			// Identity-safe cleanup: only clear `inFlight` if it still points at the round trip
			// that just settled. Nothing else in this class ever reassigns `inFlight` once a run
			// has started — `stop()` deliberately leaves it alone — so in practice this is
			// always true; it stays as a defensive invariant rather than an assumption.
			if (this.inFlight === run) this.inFlight = null;
		}

		if (this.pendingManualRefresh) {
			this.pendingManualRefresh = false;
			await this.refresh();
		}
	}

	/**
	 * One `list_applications` + `process_metrics` round trip, guarded by its own generation.
	 *
	 * The two are independent `/proc` reads — nothing here has ever depended on the other's
	 * result — so both are issued together via `allSettled` rather than awaited one after the
	 * other. Each branch below applies its own settled result exactly as before: a listing
	 * failure still shows a toast (only if still the current generation) and clears `loading`;
	 * a metrics failure is still silent, since disk I/O and descriptor counts are extra detail
	 * and losing them is not a reason to lose the process list.
	 */
	private async runOnce(silent: boolean): Promise<void> {
		const generation = ++this.generation;
		if (!silent) this.loading = true;

		const [listing, metrics] = await Promise.allSettled([
			invoke<ProcessListing>('list_applications'),
			invoke<ProcessMetrics>('process_metrics')
		]);

		if (generation === this.generation) {
			if (listing.status === 'fulfilled') {
				this.listing = listing.value;
				this.updatedAt = new Date();
				if (listing.value) appHistory.add(listing.value, this.updatedAt.getTime());
			} else {
				toasts.error(String(listing.reason));
			}
			if (!silent) this.loading = false;

			this.metrics = metrics.status === 'fulfilled' ? metrics.value : null;
		}
	}

	/**
	 * Restarts the automatic refresh timer.
	 *
	 * Refreshing is suspended while the confirmation dialog is open (`paused`): the user is
	 * deciding which processes to end, and a list that reorders underneath that decision — or
	 * worse, re-renders the dialog's contents — turns a considered choice into a gamble.
	 *
	 * The tick calls `refresh(true)` — silent, see the doc comment above — so a background tick
	 * updates the table without flashing the manual Refresh button.
	 */
	reschedule(seconds: number, paused: boolean): void {
		// Changing the interval must not invalidate an in-flight manual read.
		if (this.timer !== null) clearInterval(this.timer);
		this.timer = null;
		if (seconds > 0 && !paused) {
			this.timer = setInterval(() => void this.refresh(true), seconds * 1000);
		}
	}

	/** Stops the timer without starting a new one — the composition root's unmount cleanup. */
	stop(): void {
		if (this.timer !== null) {
			clearInterval(this.timer);
			this.timer = null;
		}

		// A manual refresh queued just before unmount must not fire afterwards. Bumping the
		// generation also means a response an already-in-flight call is still waiting on can no
		// longer land on `listing`/`metrics` once it does arrive.
		this.pendingManualRefresh = false;
		this.generation++;
		this.loading = false;

		// Deliberately does NOT touch `inFlight`. A round trip in flight at unmount time keeps
		// running — bumping the generation above already keeps its eventual response from
		// landing on `listing`/`metrics`, which is all a stale result needs. Forcing `inFlight`
		// to a cleared/"not busy" state here would be a lie: the real `invoke` calls are still
		// physically on the wire, and a remount's `refresh()` must see that and queue behind
		// them rather than opening a second, concurrent IPC pair against the same stateful
		// backend samplers (disk I/O, per-process CPU counters that assume in-order requests).
		// The controller is a module singleton and outlives any one mount, so this is safe: the
		// in-flight round trip's own `finally` in `refresh()` will clear `inFlight` once it
		// genuinely settles, whether or not the mount that started it is still around.
	}

	/**
	 * Terminates processes the user has already reviewed and confirmed.
	 *
	 * Each process is signalled concurrently, carrying the start time from the listing so a pid
	 * recycled since then cannot be hit by mistake. Failures are reported rather than swallowed:
	 * a "Quit" that silently did nothing would be worse than an error.
	 */
	async terminate(targets: GroupedProcess[], force: boolean): Promise<void> {
		const results = await Promise.allSettled(
			targets.map((target) =>
				invoke('terminate_process', {
					pid: target.pid,
					startTime: target.start_time,
					ownerUid: target.uid,
					force
				})
			)
		);
		const failures = results.flatMap((result, i) =>
			result.status === 'rejected' ? [`${targets[i].pid}: ${tb(result.reason)}`] : []
		);

		// The outcome is written *after* the refresh, not before: refresh() clears `error` when
		// the list comes back, which would have wiped the very message this is here to show.
		await this.refresh();

		// A failure is an error, not a status: the two are styled differently on purpose, and a
		// partial failure reported in the quiet grey of a success reads as one.
		if (failures.length === 0) {
			const what = plural(targets.length, 'process', 'processes');
			// Asking is not ending: a process may take a moment, or refuse. Only a force quit ends it.
			toasts.success(force ? t('Force quit {what}.', { what }) : t('Asked {what} to quit.', { what }));
		} else {
			toasts.error(t('{n} of {total} could not be quit — {first}', { n: failures.length, total: targets.length, first: failures[0] }));
		}
	}
}

export const processRefresh = new ProcessRefreshController();
