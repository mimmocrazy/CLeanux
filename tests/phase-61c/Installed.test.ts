/**
 * Phase 61C — Applications › Installed.
 *
 * Phase 33's uninstaller moved out of Cleaner › Apps (`InstalledAppsCard` inside `PackagesView`)
 * into its own tab beside Running, as ruled rows with a hover verb. The card and its tests were
 * retired together; what they pinned is pinned again here against the new view:
 *
 * - the list names every app by name, source, version and size, and an unknown size is a dash;
 * - one "Uninstall…" per row, never a bulk action, and it only ever opens the confirmation;
 * - cancelling removes nothing; confirming calls the source's own command, then re-reads;
 * - the helper's refusal is shown verbatim;
 * - search (name and package id), source filter and size sort;
 * - the scan is gated on a package manager actually being present.
 *
 * The per-source command wiring for dnf and pacman stays in phase 46/48's own files, re-pointed.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { applicationsTabCounts } from '../../src/lib/headerFigures';
import { filterInstalled, installedLineFor, sourceOptions } from '../../src/lib/installedApps';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { InstalledApp, StartupReport } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const InstalledView = (await import('../../src/lib/InstalledView.svelte')).default;

function app(overrides: Partial<InstalledApp> = {}): InstalledApp {
	return {
		id: 'apt:org.gnome.Calculator',
		name: 'Calculator',
		source: 'apt',
		identifier: 'gnome-calculator',
		architecture: 'amd64',
		version: '1:45.0-1',
		size_bytes: 2_400_000,
		icon_data_uri: null,
		installation: null,
		manually_installed: true,
		shares_package_with: [],
		...overrides
	};
}

const BRAVE = app({ id: 'snap:brave', name: 'Brave', source: 'snap', identifier: 'brave', architecture: null, version: '1.92.143', size_bytes: 350_000_000 });
const FIREFOX_FLATPAK = app({
	id: 'flatpak:user:org.mozilla.firefox',
	name: 'Firefox',
	source: 'flatpak',
	identifier: 'org.mozilla.firefox',
	architecture: null,
	installation: 'user',
	size_bytes: null
});

const ALL_AVAILABLE = { flatpak: true, snap: true, dnf: false, pacman: false, dpkg: true };

function answer(apps: InstalledApp[], extra: Record<string, (args?: unknown) => Promise<unknown>> = {}) {
	invoke.mockImplementation((command: string, args?: unknown) => {
		if (command in extra) return extra[command](args);
		if (command === 'package_managers_available') return Promise.resolve(ALL_AVAILABLE);
		if (command === 'scan_installed_apps') return Promise.resolve(apps);
		if (command === 'preview_uninstall') {
			return Promise.resolve({ packages: [(args as { selector: string }).selector], blocked: null });
		}
		return Promise.reject(`unexpected command ${command}`);
	});
}

const rows = (container: HTMLElement) => [...container.querySelectorAll('tbody tr')];
const names = (container: HTMLElement) => rows(container).map((row) => row.querySelector('.app-name')?.textContent);

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('the list', () => {
	it('names every application by name, source, version and size', async () => {
		answer([app(), BRAVE]);
		const { container } = render(InstalledView);
		await waitFor(() => expect(rows(container)).toHaveLength(2));

		const calculator = rows(container).find((row) => row.textContent?.includes('Calculator'))!;
		expect(within(calculator as HTMLElement).getByText('APT')).toBeInTheDocument();
		expect(within(calculator as HTMLElement).getByText('1:45.0-1')).toBeInTheDocument();
		expect(within(calculator as HTMLElement).getByText('gnome-calculator')).toBeInTheDocument();
		expect(within(calculator as HTMLElement).getByText('2.3 MB')).toBeInTheDocument();
	});

	it('says which Flatpak installation an app is in, and a size it was not told is a dash', async () => {
		answer([FIREFOX_FLATPAK]);
		const { container } = render(InstalledView);
		await waitFor(() => expect(rows(container)).toHaveLength(1));

		expect(screen.getByText('Flatpak · yours')).toBeInTheDocument();
		const size = container.querySelector('tbody .figure')!;
		expect(size.textContent?.trim()).toBe('—');
		expect(size.classList.contains('unknown')).toBe(true);
	});

	it('says plainly when the scan answered with nothing', async () => {
		answer([]);
		render(InstalledView);

		expect(await screen.findByText(/No source answered with any application/)).toBeInTheDocument();
	});

	it('sorts by size, largest first, from the column head', async () => {
		answer([app({ id: 'apt:small', name: 'Alpha', size_bytes: 1_000 }), app({ id: 'apt:large', name: 'Zulu', size_bytes: 999_000_000 })]);
		const { container } = render(InstalledView);
		await waitFor(() => expect(rows(container)).toHaveLength(2));
		expect(names(container)).toEqual(['Alpha', 'Zulu']);

		await fireEvent.click(screen.getByRole('button', { name: /Size/ }));

		expect(names(container)).toEqual(['Zulu', 'Alpha']);
	});

	it('narrows by the search and source the header passes in', async () => {
		answer([app(), BRAVE, FIREFOX_FLATPAK]);
		const { container, rerender } = render(InstalledView, { search: 'brave' });
		await waitFor(() => expect(names(container)).toEqual(['Brave']));

		// The package id is searchable too: it is what the uninstaller acts on.
		await rerender({ search: 'mozilla' });
		expect(names(container)).toEqual(['Firefox']);

		await rerender({ search: '', source: 'apt' });
		expect(names(container)).toEqual(['Calculator']);
	});
});

describe('uninstalling — one app at a time, always through the confirmation', () => {
	it('offers one "Uninstall…" per row, and no bulk action anywhere', async () => {
		answer([app(), BRAVE]);
		const { container } = render(InstalledView);
		await waitFor(() => expect(rows(container)).toHaveLength(2));

		expect(screen.getAllByRole('button', { name: /^Uninstall .+…$/ })).toHaveLength(2);
		for (const label of [/uninstall all/i, /remove all/i, /uninstall selected/i]) {
			expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
		}
		expect(container.querySelector('input[type="checkbox"]')).toBeNull();
	});

	it('opens the confirmation and sends nothing; cancelling sends nothing either', async () => {
		answer([app()]);
		render(InstalledView);

		await fireEvent.click(await screen.findByRole('button', { name: 'Uninstall Calculator…' }));
		const dialog = screen.getByRole('dialog');
		expect(dialog).toHaveTextContent('Uninstall Calculator?');

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(invoke.mock.calls.map(([command]) => command)).not.toContain('uninstall_apt_package');
	});

	it.each([
		[app(), 'uninstall_apt_package', { selector: 'gnome-calculator', confirmedRemovals: ['gnome-calculator'] }],
		[BRAVE, 'uninstall_snap', { name: 'brave' }],
		[FIREFOX_FLATPAK, 'uninstall_flatpak_user', { appId: 'org.mozilla.firefox' }],
		[{ ...FIREFOX_FLATPAK, id: 'flatpak:system:x', installation: 'system' as const }, 'uninstall_flatpak_system', { appId: 'org.mozilla.firefox' }]
	])('confirming %# calls the source\'s own command with its own target, then re-reads', async (target, command, args) => {
		answer([target], { [command]: () => Promise.resolve('Uninstalled') });
		render(InstalledView);

		await fireEvent.click(await screen.findByRole('button', { name: `Uninstall ${target.name}…` }));
		const verb = within(screen.getByRole('dialog')).getByRole('button', { name: 'Uninstall' });
		await waitFor(() => expect(verb).toBeEnabled());
		await fireEvent.click(verb);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith(command, args));
		await waitFor(() => expect(invoke.mock.calls.filter(([c]) => c === 'scan_installed_apps')).toHaveLength(2));
	});

	it("shows the helper's refusal verbatim", async () => {
		answer([app()], { uninstall_apt_package: () => Promise.reject('this package is essential and will not be uninstalled') });
		render(InstalledView);

		await fireEvent.click(await screen.findByRole('button', { name: 'Uninstall Calculator…' }));
		const verb = within(screen.getByRole('dialog')).getByRole('button', { name: 'Uninstall' });
		await waitFor(() => expect(verb).toBeEnabled());
		await fireEvent.click(verb);

		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('this package is essential and will not be uninstalled'));
	});
});

describe('scanning', () => {
	it('never asks when no package manager is present, and says why', async () => {
		invoke.mockImplementation((command: string) =>
			command === 'package_managers_available'
				? Promise.resolve({ flatpak: false, snap: false, dnf: false, pacman: false, dpkg: false })
				: Promise.reject('unexpected')
		);
		render(InstalledView);

		expect(await screen.findByText(/nothing to list/)).toBeInTheDocument();
		expect(invoke).not.toHaveBeenCalledWith('scan_installed_apps');
	});

	it('turns a failed first scan into an error with "Try again", which scans again', async () => {
		let attempt = 0;
		answer([], { scan_installed_apps: () => (++attempt === 1 ? Promise.reject('dpkg is locked') : Promise.resolve([app()])) });
		const { container } = render(InstalledView);

		expect(await screen.findByText('dpkg is locked')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

		await waitFor(() => expect(rows(container)).toHaveLength(1));
	});
});

describe('the rules the header reads', () => {
	it('offers only the sources this machine actually has, with their counts', () => {
		expect(sourceOptions([app(), app({ id: 'apt:b' }), BRAVE])).toEqual([
			{ value: 'all', label: 'All sources' },
			{ value: 'apt', label: 'APT (2)' },
			{ value: 'snap', label: 'Snap (1)' }
		]);
	});

	it('filters by name or package id, case-insensitively, within a source', () => {
		const apps = [app(), BRAVE, FIREFOX_FLATPAK];
		expect(filterInstalled(apps, 'GNOME', 'all').map((a) => a.name)).toEqual(['Calculator']);
		expect(filterInstalled(apps, '', 'flatpak').map((a) => a.name)).toEqual(['Firefox']);
		expect(filterInstalled(apps, 'brave', 'apt')).toEqual([]);
	});

	it('states the count, each source, and the size it could measure — saying when that is partial', () => {
		expect(installedLineFor(null)).toBeNull();
		expect(installedLineFor([app(), BRAVE, FIREFOX_FLATPAK])).toBe(
			'3 applications, 336 MB for the 2 that report a size: 1 APT, 1 Snap, 1 Flatpak.'
		);
		expect(installedLineFor([FIREFOX_FLATPAK])).toBe('1 application: 1 Flatpak.');
	});

	it('counts Installed, Startup and Services in their tabs once each store has answered', () => {
		const startup = {
			autostart: [{}, {}],
			user_units: [{}],
			system_units: [{}, {}, {}]
		} as unknown as StartupReport;

		expect(applicationsTabCounts(null, [app(), BRAVE], startup)).toEqual({
			installed: { count: '2', countLabel: '2 applications installed' },
			startup: { count: '2', countLabel: '2 login items' },
			services: { count: '4', countLabel: '4 services' }
		});
		expect(applicationsTabCounts(null, null, null)).toEqual({});
	});
});
