/**
 * Phase 31S — Applications sub-tab routing at the `App.svelte` level.
 *
 * That selecting a given `applicationsTab` id actually swaps in the right component in
 * `App.svelte`'s own routing, driven through the real UI rather than a mocked callback.
 *
 * Phase 61B: the rail's sub-view tree is gone (see `tests/phase-61b/NavRail.test.ts`), so the
 * section is chosen in the rail and the sub-view in the page's own tabs.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const STARTUP_REPORT = {
	desktop: 'GNOME',
	autostart: [
		{
			id: 'nextcloud.desktop',
			name: 'Nextcloud',
			exec: '/usr/bin/nextcloud --background',
			icon: null,
			icon_data_uri: null,
			source: 'system',
			hidden: false,
			no_display: false,
			only_show_in: [],
			not_show_in: []
		}
	],
	user_units: [],
	system_units: [],
	systemd_available: true,
	systemd_error: null
};

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		minimize: vi.fn(),
		toggleMaximize: vi.fn(),
		close: vi.fn(),
		isMaximized: vi.fn().mockResolvedValue(false),
		onResized: vi.fn().mockResolvedValue(vi.fn())
	})
}));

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

async function settle() {
	await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
	vi.useFakeTimers();
	resetScanStores();
	invoke.mockReset();
	invoke.mockImplementation((command: string) => {
		if (command === 'load_preferences') return Promise.resolve(preferences());
		if (command === 'startup_available') return Promise.resolve(true);
		if (command === 'scan_startup') return Promise.resolve(STARTUP_REPORT);
		return Promise.resolve(null);
	});
});

afterEach(() => {
	vi.useRealTimers();
});

/** Navigates to Applications and opens the given sub-tab, through the rail and the page tabs. */
async function goToApplicationsSubTab(label: string) {
	const rail = screen.getByRole('navigation', { name: 'Sections' });
	await fireEvent.click(within(rail).getByRole('button', { name: 'Applications' }));
	await fireEvent.click(screen.getByRole('tab', { name: label }));
	await settle();
}

describe('Applications sub-tab routing', () => {
	it('"Running" renders the live process list', async () => {
		render(App);
		await settle();

		// "Running" is the default sub-tab already, but Cleaner is the app's own default tab —
		// so this still needs to select Applications first.
		const rail = screen.getByRole('navigation', { name: 'Sections' });
		await fireEvent.click(within(rail).getByRole('button', { name: 'Applications' }));
		await settle();

		expect(screen.getByRole('heading', { name: 'Applications' })).toBeInTheDocument();
		// ProcessList's own toolbar/search is the tell that we are not in StartupView.
		expect(screen.queryByText(/not scanned yet/i)).not.toBeInTheDocument();
	});

	// Phase 61C: the login items and the two systemd scopes are ruled lists now. The page tab
	// names the login items, so the list carries no heading of its own; each scope keeps one.
	it('"Startup" renders only the login items, not the systemd services', async () => {
		render(App);
		await settle();
		// Phase 61C shortened "Startup Apps" to "Startup", beside Running, Installed and Services.
		await goToApplicationsSubTab('Startup');

		expect(screen.getByText('Nextcloud')).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'In your session' })).not.toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'At boot' })).not.toBeInTheDocument();
	});

	it('"Services" renders both systemd scopes, not the login items', async () => {
		render(App);
		await settle();
		await goToApplicationsSubTab('Services');

		expect(screen.getByRole('heading', { name: 'In your session' })).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: 'At boot' })).toBeInTheDocument();
		expect(screen.queryByText('Nextcloud')).not.toBeInTheDocument();
	});
});
