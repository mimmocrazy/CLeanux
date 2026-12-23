/**
 * Phase 43 — `preferences.svelte.ts` in isolation.
 *
 * `PreferencesStore` is Phase 43's extraction of the preferences `$state` object and its
 * save-queue (Phase 41) out of `App.svelte`. `tests/phase-41/preferences-queue.test.ts` already
 * proves the queue's observable behaviour end-to-end through the DOM; this file exercises the
 * same class directly, without a rendered component, plus `load()` and `setSystemOverride()`
 * which that black-box test never had to cover on their own.
 *
 * The store is a module-level singleton, so every test here runs against the same instance —
 * each test resolves whatever save it starts before finishing (never leaves the queue's
 * internal `saveInFlight` stuck `true`) so the next test starts from a settled state.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { preferences } = await import('../../src/lib/stores/preferences.svelte');

function savedPreferences() {
	return {
		refresh_seconds: 3,
		sort_column: 'name' as const,
		sort_descending: false,
		show_system: true,
		system_overrides: {},
		onboarding_completed: true,
		ui_scale: 1.25,
		vitals_poll_ms: 2000,
		big_files_min_size_bytes: 50 * 1024 * 1024,
		window_width: 1600,
		window_height: 1000,
		window_maximized: true
	};
}

/** Flushes pending microtasks and any due fake timers, without advancing the fake clock —
 *  same convention as tests/phase-41/preferences-queue.test.ts. */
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

describe('preferences (Phase 43): load()', () => {
	it('adopts whatever load_preferences returns', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'load_preferences') return Promise.resolve(savedPreferences());
			return Promise.resolve(null);
		});

		const result = await preferences.load();

		expect(result.refresh_seconds).toBe(3);
		expect(preferences.current.refresh_seconds).toBe(3);
		expect(preferences.current.ui_scale).toBe(1.25);
	});

	it('keeps its current value when load_preferences rejects — a fresh install is not an error', async () => {
		const before = { ...preferences.current };
		invoke.mockImplementation((command: string) => {
			if (command === 'load_preferences') return Promise.reject('no such file');
			return Promise.resolve(null);
		});

		const result = await preferences.load();

		expect(result).toEqual(before);
		expect(preferences.current).toEqual(before);
	});
});

describe('preferences (Phase 43): update() and its save-queue', () => {
	it('merges changes into `current` synchronously, before the save round-trips', async () => {
		let resolveSave: () => void = () => {};
		invoke.mockImplementation((command: string) => {
			if (command === 'save_preferences') {
				return new Promise<void>((resolve) => {
					resolveSave = resolve;
				});
			}
			return Promise.resolve(null);
		});
		const before = preferences.current.sort_column;

		const updatePromise = preferences.update({ sort_column: 'cpu' });

		// The merge is visible immediately — before the save this same call queued has any
		// chance to resolve.
		expect(preferences.current.sort_column).toBe('cpu');
		expect(preferences.current.sort_column).not.toBe(before);

		resolveSave();
		await updatePromise;
	});

	it('two updates while a save is in flight coalesce into exactly one trailing save', async () => {
		const saveCalls: Array<{ sort_column: string; resolve: () => void }> = [];
		invoke.mockImplementation((command: string, args?: unknown) => {
			if (command === 'save_preferences') {
				const sortColumn = (args as { preferences: { sort_column: string } }).preferences
					.sort_column;
				return new Promise<void>((resolve) => {
					saveCalls.push({ sort_column: sortColumn, resolve: () => resolve() });
				});
			}
			return Promise.resolve(null);
		});

		void preferences.update({ sort_column: 'name' });
		await settle();
		void preferences.update({ sort_column: 'memory' });
		await settle();
		void preferences.update({ sort_column: 'cpu' });
		await settle();

		// Only the first call is in flight; the other two coalesced into one queued snapshot.
		expect(saveCalls).toHaveLength(1);
		expect(saveCalls[0].sort_column).toBe('name');

		saveCalls[0].resolve();
		await settle();

		expect(saveCalls).toHaveLength(2);
		expect(saveCalls[1].sort_column).toBe('cpu');

		saveCalls[1].resolve();
		await settle();

		// No further trailing save once the newest snapshot has been sent.
		expect(saveCalls).toHaveLength(2);
	});

	it('a failed save is swallowed — a lost preference does not throw back to the caller', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'save_preferences') return Promise.reject('disk full');
			return Promise.resolve(null);
		});

		await expect(preferences.update({ show_system: true })).resolves.toBeUndefined();
		expect(preferences.current.show_system).toBe(true);
	});
});

describe('preferences (Phase 43): setSystemOverride()', () => {
	it('sets a correction for one app key', async () => {
		invoke.mockResolvedValue(null);

		preferences.setSystemOverride('flatpak:org.example.App', true);
		await settle();

		expect(preferences.current.system_overrides['flatpak:org.example.App']).toBe(true);
	});

	it('clears the correction when passed null, going back to the heuristic', async () => {
		invoke.mockResolvedValue(null);

		preferences.setSystemOverride('flatpak:org.example.App', false);
		await settle();
		preferences.setSystemOverride('flatpak:org.example.App', null);
		await settle();

		expect(preferences.current.system_overrides).not.toHaveProperty(
			'flatpak:org.example.App'
		);
	});
});
