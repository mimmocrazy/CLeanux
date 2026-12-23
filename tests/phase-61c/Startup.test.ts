/**
 * Phase 61C — Applications › Startup and › Services as ruled rows.
 *
 * The cards became lists in the Running grammar: one pill per row, the facts that qualify it as
 * quiet words with their reason on hover, a ghost verb revealed on hover or focus, and search,
 * the "cannot be changed" switch and Refresh in the page header. What the old cards pinned that
 * is product truth is pinned again here:
 *
 * - the verb only ever opens the confirmation (Phase 5's tests, re-pointed, keep the rest);
 * - the footnotes still say what disabling writes and what the boot time is not;
 * - nothing is guessed: the "Impact" pill that was read off words in the command line is gone;
 * - a failed first scan is the page, with "Try again", never an empty list;
 * - the header's figures, hidden count and search hint come from the same rules as the rows.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
	filterAutostart,
	filterUnits,
	hiddenUnitCount,
	servicesLineFor,
	startupLineFor
} from '../../src/lib/startupItems';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { AutostartEntry, StartupReport, Unit } from '../../src/lib/types';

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

const StartupView = (await import('../../src/lib/StartupView.svelte')).default;
const App = (await import('../../src/App.svelte')).default;

function entry(overrides: Partial<AutostartEntry> = {}): AutostartEntry {
	return {
		id: 'nextcloud.desktop',
		name: 'Nextcloud',
		exec: '/usr/bin/nextcloud --background',
		icon: null,
		icon_data_uri: null,
		source: 'system',
		hidden: false,
		no_display: false,
		only_show_in: [],
		not_show_in: [],
		...overrides
	};
}

function unit(overrides: Partial<Unit> = {}): Unit {
	return {
		id: 'cups.service',
		description: 'CUPS Scheduler',
		scope: 'system',
		state: 'enabled',
		active: true,
		fragment_path: '/usr/lib/systemd/system/cups.service',
		activation_ms: 412,
		triggered_by: [],
		required_by: [],
		protected: false,
		...overrides
	};
}

function report(overrides: Partial<StartupReport> = {}): StartupReport {
	return {
		desktop: 'GNOME',
		autostart: [
			entry(),
			entry({ id: 'slack.desktop', name: 'Slack', exec: '/usr/bin/slack --startup', source: 'user', hidden: true }),
			entry({ id: 'kde.desktop', name: 'KDE Wallet', exec: 'kwalletd6', only_show_in: ['KDE'] })
		],
		user_units: [unit({ id: 'syncthing.service', description: 'Syncthing', scope: 'user', activation_ms: 120 })],
		system_units: [
			unit(),
			unit({ id: 'ssh.service', description: 'OpenBSD Secure Shell', state: 'disabled', active: false, activation_ms: null }),
			unit({ id: 'dbus.socket', description: 'D-Bus Socket', state: 'static', active: false })
		],
		...overrides
	} as StartupReport;
}

function answer(scan: () => Promise<unknown> = () => Promise.resolve(report())) {
	invoke.mockImplementation((command: string) => {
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
				big_files_min_size_bytes: 100 * 1024 * 1024
			});
		if (command === 'startup_available') return Promise.resolve(true);
		if (command === 'scan_startup') return scan();
		return Promise.resolve(null);
	});
}

const rows = (container: HTMLElement) => [...container.querySelectorAll('tbody tr')] as HTMLElement[];
const scans = () => invoke.mock.calls.filter(([command]) => command === 'scan_startup').length;

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('Startup — login items as rows', () => {
	it('shows each command verbatim, one status pill, and no guessed impact', async () => {
		answer();
		const { container } = render(StartupView, { section: 'startup' });
		await waitFor(() => expect(rows(container)).toHaveLength(3));

		const nextcloud = rows(container).find((row) => row.textContent?.includes('Nextcloud'))!;
		expect(within(nextcloud).getByText('/usr/bin/nextcloud --background')).toBeInTheDocument();
		expect(within(nextcloud).getByText('enabled')).toBeInTheDocument();
		expect(nextcloud.querySelectorAll('.badge')).toHaveLength(1);
		expect(screen.queryByText(/Impact/)).not.toBeInTheDocument();

		const slack = rows(container).find((row) => row.textContent?.includes('Slack'))!;
		expect(within(slack).getByText('disabled')).toBeInTheDocument();
		expect(within(slack).getByText('Yours')).toBeInTheDocument();
	});

	it('offers one verb per row, revealed on hover but always in the accessibility tree', async () => {
		answer();
		const { container } = render(StartupView, { section: 'startup' });
		await waitFor(() => expect(rows(container)).toHaveLength(3));

		const verb = screen.getByRole('button', { name: 'Disable Nextcloud…' });
		expect(verb.closest('.row-verbs')).not.toBeNull();
		expect(verb).toHaveClass('btn-ghost');
		expect(screen.getByRole('button', { name: 'Enable Slack…' })).toBeInTheDocument();
		// A switch would claim the change had happened; this opens a confirmation first.
		expect(screen.queryByRole('switch')).not.toBeInTheDocument();
	});

	it('narrows by the search the header passes in, matching the command too', async () => {
		answer();
		const { container, rerender } = render(StartupView, { section: 'startup', search: 'slack' });
		await waitFor(() => expect(rows(container)).toHaveLength(1));

		await rerender({ search: 'kwallet' });
		expect(rows(container)[0]).toHaveTextContent('KDE Wallet');

		await rerender({ search: 'nothing-like-this' });
		expect(screen.getByText('Nothing matches the current search.')).toBeInTheDocument();
	});

	it('says what disabling writes, and that the distribution\'s files are untouched', async () => {
		answer();
		render(StartupView, { section: 'startup' });

		const notes = await screen.findByRole('complementary', { name: 'Notes' });
		expect(notes).toHaveTextContent(/never uninstalls anything/);
		expect(notes).toHaveTextContent(/Hidden=true/);
		expect(notes).toHaveTextContent(/never modified/);
	});
});

describe('Services — both systemd scopes as rows', () => {
	it('names each scope, says which one asks for authentication, and lists slowest first', async () => {
		answer();
		const { container } = render(StartupView, { section: 'services' });
		await screen.findByRole('heading', { name: 'At boot' });

		expect(screen.getByRole('heading', { name: 'In your session' })).toBeInTheDocument();
		const boot = screen.getByRole('region', { name: 'At boot' });
		expect(boot).toHaveTextContent(/asks you to authenticate/);
		expect(screen.getByRole('region', { name: 'In your session' })).not.toHaveTextContent(/asks you to authenticate/);

		// The static socket is hidden by default; the measured unit sorts above the unmeasured one.
		const bootRows = rows(boot);
		expect(bootRows.map((row) => row.querySelector('.id')?.textContent)).toEqual(['cups.service', 'ssh.service']);
		expect(within(bootRows[1]).getByText('—')).toHaveClass('unknown');
		expect(container.querySelector('.qualifier.running')).not.toBeNull();
	});

	it('shows the units that cannot be changed when the header says so, each saying why', async () => {
		answer();
		const { rerender } = render(StartupView, { section: 'services' });
		await screen.findByText('cups.service');
		expect(screen.queryByText('dbus.socket')).not.toBeInTheDocument();

		await rerender({ showUnchangeable: true });

		expect(screen.getByText('dbus.socket')).toBeInTheDocument();
		expect(screen.getByText('static').closest('.badge')).toHaveAttribute('title', expect.stringMatching(/no \[Install\] section/));
		expect(screen.queryByRole('button', { name: /dbus\.socket/ })).not.toBeInTheDocument();
	});

	it('says what the boot time is and is not', async () => {
		answer();
		render(StartupView, { section: 'services' });

		const notes = await screen.findByRole('complementary', { name: 'Notes' });
		expect(notes).toHaveTextContent(/systemd-analyze blame/);
		expect(notes).toHaveTextContent(/units start in parallel/);
	});
});

describe('scanning', () => {
	it('turns a failed first scan into the page, with "Try again", which scans again', async () => {
		let attempt = 0;
		answer(() => (++attempt === 1 ? Promise.reject('systemctl: connection refused') : Promise.resolve(report())));
		render(StartupView, { section: 'services' });

		expect(await screen.findByText('systemctl: connection refused')).toBeInTheDocument();
		expect(screen.queryByText(/Nothing scanned yet/)).not.toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

		expect(await screen.findByText('cups.service')).toBeInTheDocument();
		expect(scans()).toBe(2);
	});
});

describe('the page header', () => {
	async function openApplicationsTab(name: string) {
		vi.useFakeTimers();
		answer();
		const view = render(App);
		await vi.advanceTimersByTimeAsync(0);
		const rail = screen.getByRole('navigation', { name: 'Sections' });
		await fireEvent.click(within(rail).getByRole('button', { name: 'Applications' }));
		await fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }));
		await vi.advanceTimersByTimeAsync(0);
		return view;
	}

	it('sets the login items\' figures and refreshes them from the header', async () => {
		await openApplicationsTab('Startup');

		expect(document.querySelector('.page-header .subtitle')).toHaveTextContent('2 of 3 login items on.');
		expect(scans()).toBe(1);

		await fireEvent.click(screen.getByRole('button', { name: 'Refresh Applications' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(scans()).toBe(2);
	});

	it('puts the search and the "cannot be changed" switch, with its count, above Services', async () => {
		await openApplicationsTab('Services');

		expect(document.querySelector('.page-header .subtitle')).toHaveTextContent('4 services: 2 running now');

		const toggle = screen.getByRole('switch', { name: /Show units that cannot be changed \(1\)/ });
		expect(screen.queryByText('dbus.socket')).not.toBeInTheDocument();
		await fireEvent.click(toggle);
		expect(screen.getByText('dbus.socket')).toBeInTheDocument();

		await fireEvent.input(screen.getByRole('searchbox', { name: 'Search services' }), { target: { value: 'secure' } });
		await vi.advanceTimersByTimeAsync(300);
		expect(screen.getByText('ssh.service')).toBeInTheDocument();
		expect(screen.queryByText('cups.service')).not.toBeInTheDocument();
	});
});

describe('the rules the header and the rows share', () => {
	it('filters login items by name, command or id, alphabetically', () => {
		const all = report().autostart;
		expect(filterAutostart(all, '').map((e) => e.name)).toEqual(['KDE Wallet', 'Nextcloud', 'Slack']);
		expect(filterAutostart(all, '--startup').map((e) => e.name)).toEqual(['Slack']);
		expect(filterAutostart(all, 'NEXTCLOUD.desktop').map((e) => e.name)).toEqual(['Nextcloud']);
	});

	it('lists changeable or running units, slowest first, and counts the rest as hidden', () => {
		const r = report();
		const units = [...r.user_units, ...r.system_units];
		expect(filterUnits(units, '', false).map((u) => u.id)).toEqual(['cups.service', 'syncthing.service', 'ssh.service']);
		expect(filterUnits(units, '', true)).toHaveLength(4);
		expect(filterUnits(units, 'd-bus', true).map((u) => u.id)).toEqual(['dbus.socket']);
		expect(hiddenUnitCount(r)).toBe(1);
		expect(hiddenUnitCount(null)).toBe(0);
	});

	it('states the figures it has, and nothing before a scan', () => {
		expect(startupLineFor(null)).toBeNull();
		expect(servicesLineFor(null)).toBeNull();
		expect(startupLineFor(report())).toBe(
			'2 of 3 login items on. 1 is for another desktop and does not run here.'
		);
		expect(servicesLineFor(report())).toBe('4 services: 2 running now, 2 set to start by themselves.');
	});
});
