import { invoke } from '@tauri-apps/api/core';
import type { Preferences } from '../types';

/**
 * The persisted preferences object, and the save-queue that keeps writes to it honest.
 *
 * Phase 43 lifts this out of `App.svelte` (previously lines 224-351) as part of turning the
 * root component into a pure composition root — this class is exactly that code, unchanged in
 * behavior, given a home of its own alongside `scans.svelte.ts`/`uiScale.svelte.ts`.
 *
 * `App.svelte` still owns *when* preferences load (`preferencesLoaded`, the boot-loader gate)
 * and *what happens after* a change (`processRefresh.reschedule(...)`, which needs `dialogOpen`
 * — a piece of view state this store has no business knowing about). That orchestration stays
 * in the composition root; this class owns only the data and its persistence.
 */
class PreferencesStore {
	/**
	 * Sensible defaults until `load()` resolves. `onboarding_completed` defaults `true` so the
	 * welcome modal never flashes for a returning user while the real value is still in flight.
	 *
	 * The three window fields exist here for one reason: `update()` posts the *whole* object
	 * back on every call, so a preference changed before `load()` has resolved would otherwise
	 * send a `Preferences` with no window fields, and `#[serde(default)]` on the Rust side would
	 * quietly reset the user's window size. Values match `DEFAULT_WINDOW_WIDTH`/`HEIGHT` in
	 * `src-tauri/src/preferences.rs`.
	 */
	current = $state<Preferences>({
		refresh_seconds: 2,
		sort_column: 'memory',
		sort_descending: true,
		show_system: false,
		system_overrides: {},
		onboarding_completed: true,
		ui_scale: 1.0,
		// Matches DEFAULT_VITALS_POLL_MS in src-tauri/src/preferences.rs.
		vitals_poll_ms: 5000,
		// Matches DEFAULT_BIG_FILE_THRESHOLD_BYTES in src-tauri/src/preferences.rs.
		big_files_min_size_bytes: 100 * 1024 * 1024,
		window_width: 1440,
		window_height: 900,
		window_maximized: false
	});

	/**
	 * Phase 41. `update()` used to fire a bare `await invoke('save_preferences', ...)` on every
	 * call, with no regard for one already in flight — two saves racing the IPC round trip can
	 * resolve in either order, so a slower write of an *older* snapshot could land after a
	 * faster write of a newer one and silently roll a preference back. `saveQueued` keeps only
	 * the latest snapshot seen while a save is outstanding and, once that save settles, sends
	 * exactly one trailing save of whatever is newest by then — never more than one
	 * `save_preferences` call in flight at a time.
	 */
	private saveInFlight = false;
	private saveQueued: Preferences | null = null;

	/** Reads the saved preferences from disk. Defaults are fine on failure — an app that has
	 *  never saved before, or whose preferences file is unreadable, still starts up. */
	async load(): Promise<Preferences> {
		try {
			this.current = await invoke<Preferences>('load_preferences');
		} catch {
			// Defaults are fine.
		}
		return this.current;
	}

	private async persist(snapshot: Preferences): Promise<void> {
		try {
			await invoke('save_preferences', { preferences: snapshot });
		} catch {
			// A lost preference is not worth interrupting the user over.
		} finally {
			if (this.saveQueued !== null) {
				const next = this.saveQueued;
				this.saveQueued = null;
				await this.persist(next);
			} else {
				this.saveInFlight = false;
			}
		}
	}

	/** Merges `changes` in and queues a save, coalescing with any save already in flight. */
	async update(changes: Partial<Preferences>): Promise<void> {
		this.current = { ...this.current, ...changes };

		if (this.saveInFlight) {
			this.saveQueued = this.current;
			return;
		}
		this.saveInFlight = true;
		await this.persist(this.current);
	}

	/**
	 * Corrects the built-in `is_system` heuristic for one application, or clears the correction
	 * (`override_` is `null`) to go back to trusting the heuristic again.
	 */
	setSystemOverride(key: string, override_: boolean | null): void {
		const system_overrides = { ...this.current.system_overrides };
		if (override_ === null) {
			delete system_overrides[key];
		} else {
			system_overrides[key] = override_;
		}
		void this.update({ system_overrides });
	}
}

export const preferences = new PreferencesStore();
