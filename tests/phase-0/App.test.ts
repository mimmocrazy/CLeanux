/**
 * Phase 0 — root component tests.
 *
 * Originally these asserted the scaffolding placeholder ("CLeanux", the guiding principle
 * strapline), because in Phase 0 that was the entire window. Phase 1 replaced that
 * placeholder with the real application list, so the assertions were rewritten to check
 * what this test was always actually for: that the root component mounts and the
 * Svelte 5 + Vite + vitest chain works.
 *
 * The guiding principle is now asserted where it became load-bearing — the confirmation
 * step in `tests/phase-1/ProcessList.test.ts`.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

describe('App', () => {
	beforeEach(() => {
		invoke.mockReset();
		// Phase 23A scans Updates and Cleanable space on mount alongside the process list, so the
		// default answer must be a shape each of those survives, not just the one this file tests.
		invoke.mockImplementation((command: string) => {
			if (command === 'scan_updates') {
				return Promise.resolve({
					apt: [],
					apt_available: false,
					snaps: [],
					snap_available: false,
					snap_schedule: { timer: null, last: null, next: null },
					flatpaks: [],
					flatpak_available: false,
					context: {
						index_age_seconds: null,
						unattended_upgrades: false,
						reboot_required: false,
						reboot_required_by: []
					}
				});
			}
			if (command === 'scan_cleanup') {
				return Promise.resolve({ cache: [], trash: [], apt_archives: [] });
			}
			return Promise.resolve({ groups: [], current_uid: 1000, has_inexact_memory: false });
		});
	});

	it('mounts and shows its heading', async () => {
		render(App);

		expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
	});

	// Phase 31D made this fetch lazy: it used to fire unconditionally on start-up regardless of
	// which tab was showing, which meant the Applications tab's Loader could never actually be
	// seen — by the time a user clicked into it, the data had already arrived. It now waits for
	// the Applications/live tab's first visit; see tests/phase-31d/App.test.ts for the fuller
	// coverage of that lazy-fetch behaviour (including that it fires only once).
	it('does not ask for the process list until Applications is visited', async () => {
		render(App);

		expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
		expect(invoke).not.toHaveBeenCalledWith('list_applications');
	});

	it('asks the backend for the process list once Applications is visited', async () => {
		render(App);
		await screen.findByRole('heading', { name: 'Home' });

		await fireEvent.click(screen.getByRole('button', { name: 'Applications' }));

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_applications'));
	});

	it('surfaces a backend failure instead of showing an empty window', async () => {
		// A blank list and a broken backend must not look the same to the user.
		invoke.mockRejectedValue('permission denied');
		render(App);

		expect(await screen.findByText(/permission denied/)).toBeInTheDocument();
	});
});
