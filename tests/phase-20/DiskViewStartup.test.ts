/**
 * Phase 20 — the Disk tab is usable from the first millisecond.
 *
 * The bug this phase started from was a backend one: `list_filesystems` ran on the GTK thread
 * and `statvfs` on an unreachable mount held it there. Fixing that is necessary and not
 * sufficient — the webview has its own version of the same mistake, which is doing IPC in front
 * of the first paint. A promise that never resolves is the sharpest way to express it: if the
 * tab renders and responds with `list_filesystems` still outstanding, then nothing on screen was
 * ever waiting for it.
 *
 * These are jsdom tests, so they cannot observe frames. What they can observe is the ordering
 * that produces them: the component's DOM exists before the call is made, and every control
 * works while it is pending.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DiskView from '../../src/lib/DiskView.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

/** A promise that is never settled, standing in for a mount that will not answer. */
function never<T>(): Promise<T> {
	return new Promise<T>(() => {});
}

beforeEach(() => {
	invoke.mockReset();
});

afterEach(() => {
	vi.useRealTimers();
});

/**
 * Phase 31R: the folder `<Select>` no longer defaults to Home folder's own value — it opens on
 * a real placeholder, and `RefreshButton` is disabled until a first pick is made. Every test
 * below that used to click a pre-selected Refresh now opens the picker and chooses "Home
 * folder" first, which (since Phase 31Q) starts the scan itself — the same `scan_disk` call,
 * same `{ root: null }`, just reached through the picker instead of a bare Refresh click.
 */
async function selectHomeFolder() {
	await fireEvent.click(screen.getByRole('combobox', { name: 'Folder to measure' }));
	// `getByRole`, not `findByRole`: `Select.svelte`'s option list is a synchronous `$state`
	// toggle, not a promise — and one of this file's tests runs under fake timers, where an
	// async `findByRole`'s own polling has nothing to advance it.
	await fireEvent.click(screen.getByRole('option', { name: 'Home folder' }));
}

describe('opening the Disk tab while the mount table is slow', () => {
	it('renders its controls before asking for anything', () => {
		// Recorded from inside the mock: what the document looked like at the moment the call was
		// made. `loadFilesystems` used to run during component initialisation, before the markup
		// was attached, which is exactly the ordering that puts IPC in front of the first paint.
		let viewWasRendered: boolean | null = null;

		invoke.mockImplementation((command: string) => {
			if (command === 'list_filesystems') {
				viewWasRendered ??= document.querySelector('.disk') !== null;
			}
			return never<unknown>();
		});

		render(DiskView);

		expect(viewWasRendered).toBe(true);
	});

	// Phase 61D: Refresh moved to the shell's page header; the picker is the view's one control.
	it('shows the folder picker with the call still outstanding', () => {
		invoke.mockImplementation(() => never<unknown>());

		render(DiskView);

		expect(screen.getByLabelText('Folder to measure')).toBeTruthy();
	});

	it('starts a scan while the filesystem list is still pending', async () => {
		invoke.mockImplementation(() => never<unknown>());

		render(DiskView);
		await selectHomeFolder();

		// The button became Cancel, so the click was handled rather than queued behind the mount
		// table: a frozen tab is one where this does not happen.
		await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy());
		expect(invoke).toHaveBeenCalledWith('scan_disk', { root: null });
	});

	it('leaves the bars out rather than failing when the list never arrives', () => {
		invoke.mockImplementation(() => never<unknown>());

		const { container } = render(DiskView);

		expect(container.querySelector('.filesystems')).toBeNull();
		expect(container.querySelector('.disk')).not.toBeNull();
	});
});

describe('the progress ticker', () => {
	it('does not queue a second poll while the first is in flight', async () => {
		vi.useFakeTimers();

		// A holder rather than a bare `let`: assigning inside the callback narrows a plain
		// variable to `never`, and the test would stop compiling for a reason that is about
		// control-flow analysis rather than about the ticker.
		const poll: { answer: ((value: [number, number]) => void) | null } = { answer: null };

		invoke.mockImplementation((command: string) => {
			if (command === 'disk_scan_progress') {
				return new Promise<[number, number]>((resolve) => {
					poll.answer = resolve;
				});
			}
			return never<unknown>();
		});

		render(DiskView);
		await selectHomeFolder();

		// Four ticks' worth of time, one slow answer. Without the guard this is four calls
		// stacked on the IPC queue, each one waiting behind the last.
		await vi.advanceTimersByTimeAsync(1_800);

		const polls = () =>
			invoke.mock.calls.filter(([command]) => command === 'disk_scan_progress').length;

		expect(polls()).toBe(1);

		// Once it answers, polling resumes: the guard skips ticks, it does not stop the ticker.
		poll.answer?.([10, 20]);
		await vi.advanceTimersByTimeAsync(500);

		expect(polls()).toBeGreaterThan(1);
	});

	it('stops when the view goes away, rather than polling for the rest of the session', async () => {
		vi.useFakeTimers();
		invoke.mockImplementation(() => never<unknown>());

		const { unmount } = render(DiskView);
		await selectHomeFolder();

		await vi.advanceTimersByTimeAsync(500);
		const whileMounted = invoke.mock.calls.filter(
			([command]) => command === 'disk_scan_progress'
		).length;
		expect(whileMounted).toBeGreaterThan(0);

		// Leaving the tab mid-scan used to leave the interval running: nobody reads those answers,
		// and each one is a message on the same IPC queue as the calls somebody does read.
		unmount();
		await vi.advanceTimersByTimeAsync(4_000);

		expect(
			invoke.mock.calls.filter(([command]) => command === 'disk_scan_progress').length
		).toBe(whileMounted);
	});
});
