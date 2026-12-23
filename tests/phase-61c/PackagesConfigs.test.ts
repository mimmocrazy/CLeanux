/**
 * Phase 61C — Cleaner › Packages and Configs in the Spec Sheet grammar.
 *
 * The two cards around accordions became ruled groups, their Refresh buttons became the page
 * header's, and their verbs moved into the selection bar ("Remove…", "Purge…") or, for Flatpak,
 * stayed one per installation as a quiet "Clean…". What has to hold through that move:
 *
 * - the header refreshes the scans of the tab on screen, and carries their figures — blank
 *   before a scan, never a zero;
 * - every verb still opens its confirmation first, and nothing is removed until it is accepted;
 * - Flatpak's two installations keep two separate verbs, never one that acts on both;
 * - a failed first scan is the list, with "Try again", never an empty list.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configsLineFor, packagesLineFor } from '../../src/lib/cleanerItems';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { Conffile, FlatpakReport, ResidualPackage, SnapReport } from '../../src/lib/types';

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

const DpkgView = (await import('../../src/lib/DpkgView.svelte')).default;
const { cleanupOrchestration } = await import('../../src/lib/stores/cleanupOrchestration.svelte');
const App = (await import('../../src/App.svelte')).default;

const MB = 1024 * 1024;

const SNAP: SnapReport = {
	revisions: [
		{ name: 'brave', revision: '658', selector: 'brave:658', version: '1.92.143', channel: 'latest/stable', size_bytes: 200 * MB, is_active: false },
		{ name: 'code', revision: '252', selector: 'code:252', version: '1.104.0', channel: 'latest/stable', size_bytes: 300 * MB, is_active: false }
	],
	total_bytes: 500 * MB
};

const FLATPAK: FlatpakReport = {
	user: [{ id: 'org.gnome.Platform', branch: '47', installation: 'user', size_bytes: 400 * MB }],
	system: [
		{ id: 'org.kde.Platform', branch: '5.15-24.08', installation: 'system', size_bytes: 900 * MB },
		{ id: 'org.freedesktop.Platform', branch: '23.08', installation: 'system', size_bytes: null }
	]
};

function conffile(overrides: Partial<Conffile> = {}): Conffile {
	return { path: '/etc/example.conf', state: 'unmodified', size_bytes: 1024, ...overrides };
}

function residual(name: string, overrides: Partial<ResidualPackage> = {}): ResidualPackage {
	return {
		name,
		architecture: 'amd64',
		selector: `${name}:amd64`,
		version: '1.0',
		summary: `${name} fixture`,
		conffiles: [conffile({ path: `/etc/${name}.conf` })],
		info_files: [],
		bytes_on_disk: 2048,
		...overrides
	};
}

const RESIDUAL = [
	residual('apache2', { conffiles: [conffile({ path: '/etc/apache2/apache2.conf', state: 'locally_modified' })] }),
	residual('cups')
];

function answer(overrides: Record<string, (args?: unknown) => Promise<unknown>> = {}) {
	invoke.mockImplementation((command: string, args?: unknown) => {
		if (overrides[command]) return overrides[command](args);
		if (command === 'load_preferences')
			return Promise.resolve({
				refresh_seconds: 0,
				sort_column: 'memory',
				sort_descending: true,
				show_system: false,
				system_overrides: {},
				onboarding_completed: true,
				ui_scale: 1.0,
				vitals_poll_ms: 5000,
				big_files_min_size_bytes: 100 * MB
			});
		if (command === 'package_managers_available')
			return Promise.resolve({ snap: true, flatpak: true, dnf: false, pacman: false, dpkg: true });
		if (command === 'scan_snap_revisions') return Promise.resolve(SNAP);
		if (command === 'scan_flatpak_unused') return Promise.resolve(FLATPAK);
		if (command === 'scan_residual_configs') return Promise.resolve(RESIDUAL);
		return Promise.resolve(null);
	});
}

async function openCleanerTab(name: string) {
	render(App);
	await vi.advanceTimersByTimeAsync(0);
	const rail = screen.getByRole('navigation', { name: 'Sections' });
	await fireEvent.click(within(rail).getByRole('button', { name: 'Cleaner' }));
	await fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }));
	await vi.advanceTimersByTimeAsync(0);
}

const calls = (command: string) => invoke.mock.calls.filter(([c]) => c === command);
const line = () => document.querySelector('.page-header .subtitle')?.textContent ?? '';

beforeEach(() => {
	vi.useFakeTimers();
	invoke.mockReset();
	resetScanStores();
	cleanupOrchestration.residualPackages = null;
	cleanupOrchestration.residualError = null;
	cleanupOrchestration.residualUpdatedAt = null;
	cleanupOrchestration.dpkgLoading = false;
	cleanupOrchestration.pendingPurge = null;
});

afterEach(() => {
	vi.useRealTimers();
});

describe('Packages', () => {
	it('carries both managers’ figures, and the header refreshes both scans', async () => {
		answer();
		await openCleanerTab('Packages');

		expect(line()).toMatch(/old snap revisions and .* unused runtimes/);
		const snap = calls('scan_snap_revisions').length;
		const flatpak = calls('scan_flatpak_unused').length;

		await fireEvent.click(screen.getByRole('button', { name: 'Refresh Cleaner' }));
		await vi.advanceTimersByTimeAsync(0);

		expect(calls('scan_snap_revisions').length).toBe(snap + 1);
		expect(calls('scan_flatpak_unused').length).toBe(flatpak + 1);
	});

	it('removes snap revisions only through the selection bar and its confirmation', async () => {
		answer({ remove_snap_revisions: () => Promise.resolve('Removed 1 revision') });
		await openCleanerTab('Packages');

		const list = screen.getByRole('region', { name: 'Old snap revisions' });
		await fireEvent.click(within(list).getAllByRole('checkbox')[1]);
		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent('1 revision selected');

		await fireEvent.click(screen.getByRole('button', { name: 'Remove…' }));
		expect(screen.getByRole('dialog')).toBeInTheDocument();
		expect(calls('remove_snap_revisions')).toHaveLength(0);

		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(calls('remove_snap_revisions').at(-1)?.[1]).toEqual({ selectors: ['brave:658'] });
	});

	it('keeps one "Clean…" per Flatpak installation, each confirmed on its own', async () => {
		answer();
		await openCleanerTab('Packages');

		const user = screen.getByRole('button', { name: 'Clean your installation' });
		const system = screen.getByRole('button', { name: 'Clean the system installation' });
		expect(user).toHaveTextContent('Clean…');
		expect(system).toHaveTextContent('Clean…');
		expect(screen.queryByRole('button', { name: /clean (all|everything|both)/i })).not.toBeInTheDocument();

		await fireEvent.click(system);
		expect(screen.getByRole('dialog')).toBeInTheDocument();
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
		expect(calls('clean_flatpak_system')).toHaveLength(0);
		expect(calls('clean_flatpak_user')).toHaveLength(0);
	});

	it('a failed first snap scan is the list, with "Try again" that scans again', async () => {
		answer({ scan_snap_revisions: () => Promise.reject('snapd is not answering') });
		await openCleanerTab('Packages');

		const list = screen.getByRole('region', { name: 'Old snap revisions' });
		expect(within(list).getByText('The snap scan failed')).toBeInTheDocument();
		expect(within(list).queryByText(/No old revisions/)).not.toBeInTheDocument();

		const before = calls('scan_snap_revisions').length;
		await fireEvent.click(within(list).getByRole('button', { name: 'Try again' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(calls('scan_snap_revisions').length).toBe(before + 1);
	});
});

describe('Configs', () => {
	it('carries what dpkg holds and how much of it you edited, and the header re-reads it', async () => {
		answer();
		await openCleanerTab('Configs');

		expect(line()).toMatch(/of settings from 2 removed packages\. You edited 1 of them/);
		const before = calls('scan_residual_configs').length;
		await fireEvent.click(screen.getByRole('button', { name: 'Refresh Cleaner' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(calls('scan_residual_configs').length).toBe(before + 1);
	});

	it('flags the edited package, and purges only through the selection bar and its confirmation', async () => {
		answer();
		await openCleanerTab('Configs');

		expect(screen.getAllByText('Check first')).toHaveLength(1);
		const boxes = screen.getAllByRole('checkbox');
		await fireEvent.click(boxes[1]);
		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent('1 package selected');

		await fireEvent.click(screen.getByRole('button', { name: 'Purge…' }));
		expect(screen.getByRole('dialog')).toBeInTheDocument();
		expect(calls('purge_residual_configs')).toHaveLength(0);
		expect(cleanupOrchestration.pendingPurge?.map((pkg) => pkg.selector)).toEqual(['apache2:amd64']);
	});

	it('a failed first scan is the page, with "Try again"', async () => {
		answer({ scan_residual_configs: () => Promise.reject('dpkg database is locked') });
		await openCleanerTab('Configs');

		expect(screen.getByText('The scan failed')).toBeInTheDocument();
		expect(screen.getByText('dpkg database is locked')).toBeInTheDocument();
		expect(screen.queryByText('No packages are waiting to be purged.')).not.toBeInTheDocument();

		const before = calls('scan_residual_configs').length;
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(calls('scan_residual_configs').length).toBe(before + 1);
	});
});

describe('a database-only entry', () => {
	// Most residual kernel packages leave nothing on disk. A disclosure that opens onto nothing,
	// and a size bar measuring nothing, would both be furniture where the row has no content.
	const props = (packages: ResidualPackage[]) => ({ packages, loading: false, onScan: vi.fn(), onRequestPurge: vi.fn() });

	it('offers nothing to disclose, and says it frees no space in the size column', () => {
		render(DpkgView, props([residual('linux-image', { conffiles: [], info_files: [], bytes_on_disk: 0 })]));

		expect(screen.queryByRole('button', { name: /what purging removes/i })).not.toBeInTheDocument();
		expect(screen.getByText('database entry only')).toBeInTheDocument();
	});

	it('still discloses a package that does leave files', () => {
		render(DpkgView, props([residual('cups')]));

		expect(screen.getByRole('button', { name: 'Show what purging removes (1)' })).toBeInTheDocument();
	});

	it('hides the size bar of a zero-byte row but keeps its column', () => {
		const { container } = render(
			DpkgView,
			props([residual('linux-image', { conffiles: [], bytes_on_disk: 0 }), residual('cups')])
		);

		const bars = container.querySelectorAll('.size-bar');
		expect(bars).toHaveLength(2);
		expect(bars[0]).toHaveClass('empty');
		expect(bars[1]).not.toHaveClass('empty');
	});
});

describe('the lines under the Packages and Configs titles', () => {
	it('are blank before a scan, never a zero', () => {
		expect(packagesLineFor(null, null, { snap: true, flatpak: true })).toBeNull();
		expect(configsLineFor(null)).toBeNull();
	});

	it('leave out a manager this machine does not have', () => {
		expect(packagesLineFor(SNAP, FLATPAK, { snap: false, flatpak: true })).toBe('At least 1.3 GB in 3 unused runtimes.');
	});

	it('count an unsized runtime without guessing its size', () => {
		expect(packagesLineFor(SNAP, FLATPAK, { snap: true, flatpak: true })).toBe(
			'500 MB in 2 old snap revisions and at least 1.3 GB in 3 unused runtimes.'
		);
	});

	it('count the packages holding your edits', () => {
		expect(configsLineFor(RESIDUAL)).toBe(
			'4.0 kB of settings from 2 removed packages. You edited 1 of them, so look before purging.'
		);
		expect(configsLineFor([])).toBe('No settings left behind by removed packages.');
	});
});
