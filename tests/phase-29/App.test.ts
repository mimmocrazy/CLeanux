/**
 * Phase 29 — the Applications tab no longer goes blank before its first `list_applications`
 * round trip resolves. `tests/phase-14/App.test.ts` already covers Home-as-default and the
 * removed memory/swap footer; this file covers only the delta: what renders in the gap between
 * clicking the tab and the listing arriving.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { processRefresh } from '../../src/lib/stores/processRefresh.svelte';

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

const PREFERENCES = {
	refresh_seconds: 5,
	sort_column: 'memory',
	sort_descending: true,
	show_system: false,
	system_overrides: {}
};

describe('App (Phase 29): Applications tab before the first listing arrives', () => {
	let resolveListing: (value: typeof LISTING) => void;

	beforeEach(() => {
		invoke.mockReset();
		// `processRefresh` is a module singleton, and the first test in this file deliberately
		// resolves its round trip (see the comment there) so it doesn't leave a permanently
		// pending `inFlight` behind for later tests. That means `listing` carries over between
		// tests in this file the way it never would across two real app launches — reset it so
		// each test starts from the same `listing === null` state `Loader`'s visibility depends
		// on.
		processRefresh.listing = null;
		processRefresh.metrics = null;
		const pending = new Promise<typeof LISTING>((resolve) => {
			resolveListing = resolve;
		});
		invoke.mockImplementation((command: string) => {
			switch (command) {
				case 'list_applications':
					return pending;
				case 'load_preferences':
					return Promise.resolve(PREFERENCES);
				default:
					return Promise.resolve(null);
			}
		});
	});

	it('shows the Loader, not a blank panel, while list_applications is still in flight', async () => {
		render(App);
		await screen.findByRole('heading', { name: 'Home' });

		await fireEvent.click(screen.getByRole('button', { name: 'Applications' }));
		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Applications' })).toBeInTheDocument()
		);

		expect(screen.getByRole('status', { name: 'Reading your applications' })).toBeInTheDocument();
		expect(screen.queryByRole('table')).not.toBeInTheDocument();

		// `processRefresh` is a module singleton that outlives this test's own `App` mount, and
		// Phase 43's identity-safe `inFlight` tracking means `stop()` (run by App's unmount
		// cleanup between tests) can no longer force it to "not busy" while this round trip is
		// still physically pending — see processRefresh.svelte.ts. Leaving `list_applications`
		// permanently unresolved here would wedge the very next test's own `refresh()` behind a
		// promise nothing is ever going to settle for it.
		resolveListing(LISTING);
		await waitFor(() =>
			expect(
				screen.queryByRole('status', { name: 'Reading your applications' })
			).not.toBeInTheDocument()
		);
	});

	it('replaces the Loader with ProcessList once the listing resolves', async () => {
		render(App);
		await screen.findByRole('heading', { name: 'Home' });

		await fireEvent.click(screen.getByRole('button', { name: 'Applications' }));
		await waitFor(() =>
			expect(screen.getByRole('status', { name: 'Reading your applications' })).toBeInTheDocument()
		);

		resolveListing(LISTING);

		await waitFor(() =>
			expect(screen.queryByRole('status', { name: 'Reading your applications' })).not.toBeInTheDocument()
		);
	});
});
