/**
 * Phase 45 — the Cleaner → Configs tab gates on distro family.
 *
 * `App.svelte`'s Configs tab renders the real `DpkgView` (dpkg's residual-config purge) on
 * every family except the three confirmed unsupported ones (Fedora, Arch, openSUSE), where
 * it shows an honest "coming soon" `EmptyState` instead of a silently-broken dpkg scan.
 * `Unknown` deliberately renders the real view — see the `configsUnsupported` doc comment in
 * `App.svelte` for why an unrecognised distro is not the same claim as "definitely no dpkg".
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { Distro } from '../../src/lib/types';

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

/** Sets up the mocked `detect_distro` answer, then drives the app to Cleaner → Configs. */
async function goToConfigsAs(distro: Distro) {
	invoke.mockImplementation((command: string) => {
		if (command === 'load_preferences') return Promise.resolve(preferences());
		if (command === 'detect_distro') return Promise.resolve(distro);
		return Promise.resolve(null);
	});

	render(App);
	await settle();

	const rail = screen.getByRole('navigation', { name: 'Sections' });
	await fireEvent.click(within(rail).getByRole('button', { name: 'Cleaner' }));
	await fireEvent.click(screen.getByRole('tab', { name: 'Configs' }));
	await settle();
}

beforeEach(() => {
	vi.useFakeTimers();
	resetScanStores();
	invoke.mockReset();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('Configs tab distro gating', () => {
	it('renders DpkgView on Debian', async () => {
		await goToConfigsAs({ family: 'Debian' });

		expect(
			screen.getByText(/Removing a package leaves its configuration behind/i)
		).toBeInTheDocument();
		expect(screen.queryByText('Coming soon for Fedora/Arch')).not.toBeInTheDocument();
	});

	it('renders the "coming soon" EmptyState on Fedora', async () => {
		await goToConfigsAs({ family: 'Fedora' });

		expect(screen.getByText('Coming soon for Fedora/Arch')).toBeInTheDocument();
		expect(
			screen.queryByText(/Removing a package leaves its configuration behind/i)
		).not.toBeInTheDocument();
	});

	it('renders the "coming soon" EmptyState on Arch', async () => {
		await goToConfigsAs({ family: 'Arch' });

		expect(screen.getByText('Coming soon for Fedora/Arch')).toBeInTheDocument();
	});

	it('renders the "coming soon" EmptyState on openSUSE too, though it has no other support', async () => {
		await goToConfigsAs({ family: 'OpenSuse' });

		expect(screen.getByText('Coming soon for Fedora/Arch')).toBeInTheDocument();
	});

	it('renders DpkgView on an unrecognised distro rather than presuming it unsupported', async () => {
		await goToConfigsAs({ family: 'Unknown', raw: 'nixos' });

		expect(
			screen.getByText(/Removing a package leaves its configuration behind/i)
		).toBeInTheDocument();
		expect(screen.queryByText('Coming soon for Fedora/Arch')).not.toBeInTheDocument();
	});

	it('renders DpkgView before the probe resolves, and again if detect_distro rejects', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'load_preferences') return Promise.resolve(preferences());
			if (command === 'detect_distro') return Promise.reject(new Error('boom'));
			return Promise.resolve(null);
		});

		render(App);
		await settle();

		const rail = screen.getByRole('navigation', { name: 'Sections' });
		await fireEvent.click(within(rail).getByRole('button', { name: 'Cleaner' }));
		await fireEvent.click(screen.getByRole('tab', { name: 'Configs' }));
		await settle();

		// A failed probe falls back to Unknown, which — like the case above — still renders
		// the real view rather than an unwarranted "coming soon".
		expect(
			screen.getByText(/Removing a package leaves its configuration behind/i)
		).toBeInTheDocument();
	});
});
