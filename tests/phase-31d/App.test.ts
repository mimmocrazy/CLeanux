/**
 * Phase 31D, items 1 and 6.
 *
 * Item 1: the Applications listing/metrics fetch that gates `Loader` (`listing === null`) used
 * to fire unconditionally in `onMount`, regardless of which tab was showing at launch. By the
 * time a user could click into Applications, the fetch had already resolved, so `Loader` could
 * never actually be seen. It is now deferred to the moment the Applications/live tab is first
 * visited.
 *
 * Item 6: the periodic auto-refresh timer used to call the same `refresh()` the manual button
 * uses, toggling the same `loading` flag the button's spinner/disabled state reads — so every
 * background tick flashed the toolbar's Refresh button. The timer now calls `refresh(true)`,
 * which updates `listing`/`metrics` without touching `loading` at all.
 *
 * Fake timers are used throughout this file (rather than only where the periodic interval is
 * under test) so no test leaves a real, unmanaged `setTimeout` (the 750ms CPU-baseline sample
 * `refresh()` schedules after its own first fetch) ticking in the background once its test has
 * finished and moved on — a real leaked timer firing during a *later* test would call the
 * shared mocked `invoke` unexpectedly and make that test's own call-count assertions flaky.
 */
import { render, screen } from '@testing-library/svelte';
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

const LISTING = { groups: [], current_uid: 1000, has_inexact_memory: false, system: SYSTEM };

function preferences(refreshSeconds: number) {
	return {
		refresh_seconds: refreshSeconds,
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

/** Flushes both pending microtasks (mocked-`invoke` promises resolving) and any due fake
 *  timers, without advancing the fake clock — enough for Svelte's effects and the mounted
 *  async functions above to settle after an action. */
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

describe('App (Phase 31D), item 1: the Applications fetch is lazy', () => {
	beforeEach(() => {
		invoke.mockImplementation((command: string) => {
			switch (command) {
				case 'list_applications':
					return Promise.resolve(LISTING);
				case 'load_preferences':
					return Promise.resolve(preferences(0));
				default:
					return Promise.resolve(null);
			}
		});
	});

	it('never calls list_applications while Home is the active tab', async () => {
		render(App);
		await settle();
		expect(screen.getByRole('heading', { name: 'Home' })).toBeInTheDocument();

		expect(invoke).not.toHaveBeenCalledWith('list_applications');
	});

	it('fetches list_applications the first time the Applications/live tab is visited', async () => {
		render(App);
		await settle();

		await fireEvent.click(screen.getByRole('button', { name: 'Applications' }));
		await settle();

		expect(invoke).toHaveBeenCalledWith('list_applications');
	});
});

describe('App (Phase 31D), item 6: the auto-refresh timer never flashes the manual button', () => {
	it('a background tick swaps the table data without the Refresh button ever reading "Refreshing…"', async () => {
		let tickResolve: (value: typeof LISTING) => void = () => {};
		let callCount = 0;

		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') {
				callCount += 1;
				// Calls 1 and 2 are the initial fetch and its 750ms non-silent follow-up
				// sample (both unchanged by item 6, so both resolve normally). Call 3 onward
				// is the periodic timer's own silent tick — held pending so "still loading"
				// would be observable if the tick were non-silent.
				if (callCount <= 2) return Promise.resolve(LISTING);
				return new Promise((resolve) => {
					tickResolve = resolve;
				});
			}
			if (command === 'load_preferences') return Promise.resolve(preferences(5));
			return Promise.resolve(null);
		});

		render(App);
		await settle();

		await fireEvent.click(screen.getByRole('button', { name: 'Applications' }));
		await settle();

		expect(screen.getByRole('button', { name: 'Refresh Applications' })).not.toBeDisabled();

		// Advances past the 750ms non-silent follow-up sample (call 2, resolves and settles
		// the button back down) and the 5s periodic interval (call 3, the silent tick under
		// test here, left pending).
		await vi.advanceTimersByTimeAsync(5_000);

		const button = screen.getByRole('button', { name: 'Refresh Applications' });
		expect(button).toBeInTheDocument();
		expect(button).not.toBeDisabled();
		expect(screen.queryByRole('button', { name: 'Refreshing…' })).not.toBeInTheDocument();
		expect(callCount).toBeGreaterThanOrEqual(3);

		tickResolve(LISTING);
		await settle();
	});
});
