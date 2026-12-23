/**
 * Phase 31S — Cleaner sub-tab routing at the `App.svelte` level.
 *
 * Companion to `ApplicationsSubtabs.test.ts`: this covers that selecting a `cleanerTab` id
 * (Phase 61B: from the page's own tabs, the rail tree being gone) actually swaps in the
 * right view — `PackagesView` for `packages`, `DpkgView` for `configs`, and `CleanupView` (with a
 * matching `section` prop) for the four scan-first categories introduced in this phase.
 *
 * Phase 61C: the installed-applications list left Cleaner › Apps for Applications › Installed,
 * so what stayed (old snap revisions, unused Flatpak runtimes) is the "Packages" tab, and the
 * Cleaner opens on System & Trash — the scan the rest of the section is built around.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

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
		return Promise.resolve(null);
	});
});

afterEach(() => {
	vi.useRealTimers();
});

/** Navigates to Cleaner and opens the given sub-tab, through the rail and the page tabs. */
async function goToCleanerSubTab(label: string) {
	const rail = screen.getByRole('navigation', { name: 'Sections' });
	await fireEvent.click(within(rail).getByRole('button', { name: 'Cleaner' }));
	await fireEvent.click(screen.getByRole('tab', { name: label }));
	await settle();
}

describe('Cleaner sub-tab routing', () => {
	it('opens on "System & Trash" by default', async () => {
		render(App);
		await settle();

		const rail = screen.getByRole('navigation', { name: 'Sections' });
		await fireEvent.click(within(rail).getByRole('button', { name: 'Cleaner' }));
		await settle();

		expect(screen.getByRole('tab', { name: /System & Trash/ })).toHaveAttribute('aria-selected', 'true');
		expect(screen.getByText(/A scan only looks:/i)).toBeInTheDocument();
	});

	it('"Packages" renders PackagesView — Snap and Flatpak lists, and no uninstaller', async () => {
		render(App);
		await settle();
		await goToCleanerSubTab('Packages');

		expect(screen.getByRole('region', { name: 'Old snap revisions' })).toBeInTheDocument();
		expect(screen.queryByText('Installed Applications')).not.toBeInTheDocument();
		expect(screen.getByRole('region', { name: 'Unused Flatpak runtimes' })).toBeInTheDocument();
	});

	it('"Configs" renders DpkgView, not the cleanup categories', async () => {
		render(App);
		await settle();
		await goToCleanerSubTab('Configs');

		expect(
			screen.getByText(/Removing a package leaves its configuration behind/i)
		).toBeInTheDocument();
		expect(screen.queryByRole('region', { name: 'Old snap revisions' })).not.toBeInTheDocument();
	});

	it('"System & Trash" renders CleanupView with section="cache"', async () => {
		render(App);
		await settle();
		await goToCleanerSubTab('System & Trash');

		// Cache is the only section whose empty state uses this exact sentence — Dev/Leftovers/
		// Large Files each have their own description of what their scan does (see below).
		expect(screen.getByText(/A scan only looks:/i)).toBeInTheDocument();
	});

	it('"Dev Environments" renders CleanupView with section="dev"', async () => {
		render(App);
		await settle();
		await goToCleanerSubTab('Dev Environments');

		// Phase 31V removed the section's own duplicate `.dev-header` heading — the rail's own
		// tab pill ("Dev Environments", just clicked) already names the section, so which one
		// rendered is confirmed by its unique EmptyState copy instead.
		expect(screen.getByText(/^A scan walks your home directory/)).toBeInTheDocument();
	});

	it('"Leftovers" renders CleanupView with section="leftovers"', async () => {
		render(App);
		await settle();
		await goToCleanerSubTab('Leftovers');

		expect(screen.getByText(/^A scan lists every folder under ~\/snap/)).toBeInTheDocument();
	});

	it('"Large Files" renders CleanupView with section="bigfiles"', async () => {
		render(App);
		await settle();
		await goToCleanerSubTab('Large Files');

		expect(screen.getByText(/^A scan lists every file at or above the threshold/)).toBeInTheDocument();
	});
});
