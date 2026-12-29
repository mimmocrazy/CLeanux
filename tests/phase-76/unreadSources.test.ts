/**
 * Phase 76 — a package system that does not answer.
 *
 * Snap or Flatpak failing to say what is installed must never read as "nothing is installed":
 * not as an empty list, and above all not as folders left behind by apps that are still there.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CleanupView from '../../src/lib/CleanupView.svelte';
import InstalledView from '../../src/lib/InstalledView.svelte';
import { leftoversLineFor } from '../../src/lib/cleanerItems';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { LeftoverReport, UnreadSource } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const MACHINE = { flatpak: true, snap: false, dnf: false, pacman: false, dpkg: false, system_image: true, brew: false };
const FAILED: UnreadSource = { source: 'flatpak', reason: 'flatpak: symbol lookup error' };
const EMPTY: LeftoverReport = { snap: [], flatpak: [] };

let answers: Record<string, unknown>;
const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command);
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
	invoke.mockReset();
	answers = { package_managers_available: MACHINE, scan_installed_apps: [], unread_app_sources: [] };
	invoke.mockImplementation((command: string) => Promise.resolve(answers[command] ?? null));
	resetScanStores();
});

describe('Cleaner, Leftovers', () => {
	const open = (leftoversReport: LeftoverReport, onScanLeftovers = vi.fn()) => {
		render(CleanupView, {
			section: 'leftovers',
			report: null,
			loading: false,
			onScan: vi.fn(),
			onRequestDelete: vi.fn(),
			leftoversReport,
			onScanLeftovers
		});
		return onScanLeftovers;
	};

	it('says which system could not be read, why, and that nothing of it is listed', async () => {
		const scan = open({ ...EMPTY, unread: [FAILED] });
		expect(screen.getByText('Flatpak could not be read')).toBeInTheDocument();
		expect(screen.getByText(/None of its folders is listed.*symbol lookup error/)).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(scan).toHaveBeenCalledOnce();
	});

	it('does not say there is nothing to clean in what it could not read', () => {
		open({ ...EMPTY, unread: [FAILED] });
		const nothing = screen.queryByText(/Nothing to clean in/);
		expect(nothing?.textContent ?? '').not.toContain('Flatpak');
	});

	it('shows no such notice when both answered', () => {
		open({ ...EMPTY, unread: [] });
		expect(screen.queryByText(/could not be read/)).toBeNull();
	});

	it('does not claim in the header that there are no leftovers', () => {
		expect(leftoversLineFor({ ...EMPTY, unread: [FAILED] })).toBeNull();
		expect(leftoversLineFor(EMPTY)).toMatch(/^No leftovers/);
	});
});

describe('Applications, Installed', () => {
	it('says that Flatpak could not be read, and asks again on Try again', async () => {
		answers.unread_app_sources = [FAILED];
		render(InstalledView);
		await settle();
		expect(screen.getByText('Flatpak could not be read')).toBeInTheDocument();

		answers.unread_app_sources = [];
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await settle();
		expect(screen.queryByText('Flatpak could not be read')).toBeNull();
		expect(calls('unread_app_sources')).toHaveLength(2);
	});

	it('does not ask on a machine with neither Snap nor Flatpak', async () => {
		answers.package_managers_available = { ...MACHINE, flatpak: false };
		render(InstalledView);
		await settle();
		expect(calls('unread_app_sources')).toHaveLength(0);
	});
});
