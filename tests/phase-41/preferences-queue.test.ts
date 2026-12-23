/**
 * Phase 41 — the preferences save-queue in App.svelte.
 *
 * `prompt_bug_audit.md` found `updatePreferences` firing a bare `await invoke('save_preferences',
 * ...)` on every call with no regard for one already outstanding: two saves racing the IPC round
 * trip can resolve in either order, so a slower write of an *older* snapshot landing after a
 * faster write of a newer one would silently roll a preference back. `updatePreferences` now
 * serializes saves — at most one `save_preferences` call in flight, with any snapshot that
 * changes mid-save coalesced into a single trailing save of whatever is newest once the in-flight
 * one settles.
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

function preferences() {
	return {
		refresh_seconds: 0,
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

describe('App (Phase 41): the preferences save-queue', () => {
	it('two save_preferences calls resolving out of order leave the newer value as the final one sent', async () => {
		const saveCalls: Array<{ sort_column: string; resolve: () => void }> = [];

		invoke.mockImplementation((command: string, args?: unknown) => {
			if (command === 'list_applications') return Promise.resolve(LISTING);
			if (command === 'load_preferences') return Promise.resolve(preferences());
			if (command === 'save_preferences') {
				const sortColumn = (args as { preferences: { sort_column: string } }).preferences
					.sort_column;
				return new Promise<void>((resolve) => {
					saveCalls.push({ sort_column: sortColumn, resolve: () => resolve() });
				});
			}
			return Promise.resolve(null);
		});

		render(App);
		await settle();

		// Two sort-column clicks in quick succession, before the first save has resolved: the
		// second call must not start a concurrent second IPC round trip — it queues instead.
		await fireEvent.click(screen.getByRole('button', { name: 'Applications' }));
		await settle();

		const nameHeader = screen.getByRole('button', { name: 'Name' });
		const memoryHeader = screen.getByRole('button', { name: 'Memory' });

		await fireEvent.click(nameHeader);
		await settle();
		await fireEvent.click(memoryHeader);
		await settle();

		// Only one save_preferences call is in flight at this point.
		expect(saveCalls).toHaveLength(1);
		expect(saveCalls[0].sort_column).toBe('name');

		// Resolve the first (older) call last, after the trailing save fires, to prove the
		// queue — not resolution order — decides what wins.
		saveCalls[0].resolve();
		await settle();

		expect(saveCalls).toHaveLength(2);
		expect(saveCalls[1].sort_column).toBe('memory');

		saveCalls[1].resolve();
		await settle();

		// No further trailing save: the queue is empty once the newest snapshot has been sent.
		expect(saveCalls).toHaveLength(2);
	});

	it('N rapid preference changes while a save is in flight issue exactly one trailing save', async () => {
		const saveCalls: Array<{ sort_column: string; resolve: () => void }> = [];

		invoke.mockImplementation((command: string, args?: unknown) => {
			if (command === 'list_applications') return Promise.resolve(LISTING);
			if (command === 'load_preferences') return Promise.resolve(preferences());
			if (command === 'save_preferences') {
				const sortColumn = (args as { preferences: { sort_column: string } }).preferences
					.sort_column;
				return new Promise<void>((resolve) => {
					saveCalls.push({ sort_column: sortColumn, resolve: () => resolve() });
				});
			}
			return Promise.resolve(null);
		});

		render(App);
		await settle();

		await fireEvent.click(screen.getByRole('button', { name: 'Applications' }));
		await settle();

		// Phase 61C: the Running table's sortable heads are Name, CPU and Memory (Started left
		// with the mockup's column set), so the burst is three distinct changes, not four.
		const headers = ['Name', 'CPU', 'Memory'];
		for (const label of headers) {
			await fireEvent.click(screen.getByRole('button', { name: label }));
			await settle();
		}

		// The first click started the in-flight save; the rest coalesced into one queued
		// snapshot — never more than one save outstanding at a time.
		expect(saveCalls).toHaveLength(1);

		saveCalls[0].resolve();
		await settle();

		// Exactly one trailing save, carrying the last of the changes.
		expect(saveCalls).toHaveLength(2);
		expect(saveCalls[1].sort_column).toBe('memory');

		saveCalls[1].resolve();
		await settle();

		expect(saveCalls).toHaveLength(2);
	});
});
