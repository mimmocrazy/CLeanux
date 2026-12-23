/**
 * Phase 42/43 — the Applications refresh never runs two IPC round trips at once.
 *
 * Phase 42 gave `refresh()` a generation counter: each call captures it at the start, and a
 * response is applied only if that generation is still current when it arrives — closing the
 * case where a slower older call's response lands *after* a faster newer one and overwrites
 * `listing`/`metrics` with stale data. That alone never stopped the auto-refresh timer's silent
 * tick and a manual "Refresh" click from being outstanding *on the wire* at the same time — a
 * silent tick never sets `loading`, so the button stayed clickable while one was pending, and a
 * click there started a second, parallel `list_applications`/`process_metrics` pair. Phase 43
 * closes that: `ProcessRefreshController.refresh()` now allows at most one such pair in flight,
 * and a manual refresh requested while one is running queues instead of running alongside it —
 * see `src/lib/stores/processRefresh.svelte.ts`. This file proves both properties hold together,
 * through the same DOM flow; `tests/phase-43/process-refresh-controller.test.ts` covers the
 * controller directly, in isolation.
 *
 * Reproduces the real overlap rather than calling `refresh()` directly (it is not exported):
 * visiting the Applications tab starts the first fetch, its own 750ms CPU-baseline follow-up
 * fetch resolves normally, then the periodic timer's silent tick is held pending while a manual
 * "Refresh" click is fired — exactly `tests/phase-31d/App.test.ts`'s own `callCount` staging,
 * extended to control what each call resolves with instead of only when.
 */
import { render, screen, within } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		minimize: vi.fn(),
		toggleMaximize: vi.fn(),
		close: vi.fn(),
		isMaximized: vi.fn().mockResolvedValue(false),
		onResized: vi.fn().mockResolvedValue(vi.fn())
	})
}));

const SYSTEM = {
	memory_total_kilobytes: 16_000_000,
	memory_available_kilobytes: 10_000_000,
	swap_total_kilobytes: 2_000_000,
	swap_used_kilobytes: 100_000,
	memory_cached_kilobytes: 4_000_000,
	memory_free_kilobytes: 2_000_000,
	load_average: [0.5, 0.4, 0.3] as [number, number, number],
	core_count: 4
};

function listingNamed(name: string) {
	return {
		groups: [
			{
				key: `desktop:${name}`,
				name,
				icon: null,
				icon_data_uri: null,
				origin: { kind: 'deb' },
				signal: 'cgroup_app',
				processes: [
					{
						pid: 4321,
						ppid: 1,
						label: 'main',
						uid: 1000,
						start_time: 9900,
						memory_kilobytes: 100_000,
						memory_exact: true,
						exe: `/usr/bin/${name.toLowerCase()}`,
						cpu_percent: 1,
						threads: 1
					}
				],
				memory_kilobytes: 100_000,
				memory_exact: true,
				is_system: false,
				cpu_percent: 1,
				started_ticks: 60_000,
				threads: 1
			}
		],
		current_uid: 1000,
		has_inexact_memory: false,
		has_cpu_baseline: true,
		boot_time_epoch: 1_784_711_569,
		ticks_per_second: 100,
		system: SYSTEM
	};
}

function preferences() {
	return {
		refresh_seconds: 5,
		sort_column: 'memory',
		sort_descending: true,
		show_system: false,
		system_overrides: {},
		onboarding_completed: true,
		ui_scale: 1.0,
		vitals_poll_ms: 5000,
		big_files_min_size_bytes: 100 * 1024 * 1024
	};
}

/** Flushes pending microtasks and any due fake timers, without advancing the fake clock. */
async function settle() {
	await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
	vi.useFakeTimers();
	invoke.mockReset();
});

afterEach(() => {
	vi.useRealTimers();
});

/** The stream above the list names the same applications (Phase 64). */
const inList = () => within(screen.getByRole('table'));

describe('App (Phase 42/43): refresh() never overlaps, and never applies a superseded response', () => {
	it('a manual refresh requested mid-tick queues instead of running in parallel, and still lands correctly', async () => {
		let listCallCount = 0;
		let tickResolve: (value: unknown) => void = () => {};
		let manualClickResolve: (value: unknown) => void = () => {};

		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') {
				listCallCount += 1;
				// Calls 1 and 2: the tab-visit fetch and its 750ms non-silent follow-up sample —
				// both resolve immediately, exactly like tests/phase-31d/App.test.ts.
				if (listCallCount <= 2) return Promise.resolve(listingNamed('Baseline'));
				// Call 3: the periodic timer's own silent tick — held pending so a manual click
				// arrives while this one is still the only call outstanding.
				if (listCallCount === 3) {
					return new Promise((resolve) => {
						tickResolve = resolve;
					});
				}
				// Call 4: the manual refresh, queued behind call 3 rather than running beside it.
				return new Promise((resolve) => {
					manualClickResolve = resolve;
				});
			}
			if (command === 'process_metrics') return Promise.resolve(null);
			if (command === 'load_preferences') return Promise.resolve(preferences());
			return Promise.resolve(null);
		});

		render(App);
		await settle();

		await fireEvent.click(screen.getByRole('button', { name: 'Applications' }));
		await settle();
		expect(inList().getByText('Baseline')).toBeInTheDocument();

		// Past the 750ms follow-up (call 2, already accounted for) and the 5s periodic interval,
		// which starts call 3 and leaves it pending.
		await vi.advanceTimersByTimeAsync(5_000);
		expect(listCallCount).toBe(3);

		// The silent tick never touched `loading`, so the manual button is still clickable — but
		// clicking it now must not start a second, parallel IPC call: it queues instead, see
		// `ProcessRefreshController.refresh()`'s in-flight guard.
		expect(screen.getByRole('button', { name: 'Refresh Applications' })).not.toBeDisabled();
		await fireEvent.click(screen.getByRole('button', { name: 'Refresh Applications' }));
		await settle();
		expect(listCallCount).toBe(3);

		// The tick's own response lands — still the only call in flight, so it is applied.
		tickResolve(listingNamed('FromTick'));
		await settle();
		expect(inList().getByText('FromTick')).toBeInTheDocument();

		// Only now does the queued manual refresh actually run, one call after the other.
		expect(listCallCount).toBe(4);

		manualClickResolve(listingNamed('FromManualClick'));
		await settle();
		expect(inList().getByText('FromManualClick')).toBeInTheDocument();
		expect(inList().queryByText('FromTick')).not.toBeInTheDocument();

		// And the queued call's own `finally` clears the spinner it set when it started running.
		expect(screen.queryByRole('button', { name: 'Refreshing…' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Refresh Applications' })).not.toBeDisabled();
	});
});
