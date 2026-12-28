/**
 * Phase 76 — Homebrew in Updates, Installed and Cleaner.
 *
 * What it must never do: change anything Homebrew has not said first, read an error as "up to
 * date", or offer what brew can do only in a terminal.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InstalledView from '../../src/lib/InstalledView.svelte';
import PackagesView from '../../src/lib/PackagesView.svelte';
import UpdatesView from '../../src/lib/UpdatesView.svelte';
import { brewRefusal, filterInstalled, installedLineFor } from '../../src/lib/installedApps';
import { failedUpdateManagers, updatePartsFor } from '../../src/lib/homeMetrics';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { BrewDetails, BrewUpdate, InstalledApp, UpdateReport, UpgradePlan } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const MACHINE = { flatpak: false, snap: false, dnf: false, pacman: false, dpkg: false, system_image: true, brew: true };

const update = (name: string, over: Partial<BrewUpdate> = {}): BrewUpdate => ({
	kind: 'formula',
	name,
	installed_versions: ['1.0'],
	new_version: '1.1',
	pinned: false,
	...over
});

const report = (brew: BrewUpdate[], brew_error: string | null = null): UpdateReport => ({
	apt: [],
	apt_available: false,
	snaps: [],
	snap_available: false,
	snap_schedule: { timer: null, last: null, next: null },
	flatpaks: [],
	flatpak_available: false,
	brew,
	brew_available: true,
	brew_error,
	context: { index_age_seconds: null, unattended_upgrades: false, reboot_required: false, reboot_required_by: [] }
});

const app = (name: string, over: Partial<BrewDetails> = {}): InstalledApp => ({
	id: `brew:formula:${name}`,
	name,
	source: 'brew',
	identifier: name,
	architecture: null,
	version: '1.0',
	size_bytes: 1000,
	icon_data_uri: null,
	installation: null,
	manually_installed: true,
	shares_package_with: [],
	brew: { kind: 'formula', description: 'Command-line fuzzy finder', versions: ['1.0'], needed_by: [], pinned: false, own: false, ...over }
});

const PLAN: UpgradePlan = {
	kind: 'formula',
	requested: ['fzf'],
	changes: [
		{ name: 'fzf', from: '1.0', to: '1.1', download_bytes: 2_000_000 },
		{ name: 'icu4c', from: '78.1', to: '78.2', download_bytes: null }
	],
	from_source: []
};

let answers: Record<string, unknown>;
const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command);
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
	invoke.mockReset();
	answers = { package_managers_available: MACHINE, updates_available: true, scan_installed_apps: [] };
	invoke.mockImplementation((command: string) => {
		const answer = answers[command];
		return answer instanceof Error ? Promise.reject(answer.message) : Promise.resolve(answer ?? null);
	});
	resetScanStores();
});
afterEach(() => vi.useRealTimers());

describe('Updates', () => {
	async function open(found: UpdateReport) {
		answers.scan_updates = found;
		render(UpdatesView, { activeTab: 'brew' });
		await settle();
	}
	async function choose(name: string) {
		await fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(name) }));
		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade selected…' }));
		await settle();
	}

	it('shows everything Homebrew would change before anything does, and sends back that plan', async () => {
		answers.preview_brew_upgrade = PLAN;
		answers.upgrade_brew = 'Homebrew has finished updating.';
		await open(report([update('fzf'), update('gh')]));
		await choose('fzf');

		expect(calls('preview_brew_upgrade').map(([, args]) => args)).toEqual([{ kind: 'formula', names: ['fzf'] }]);
		const dialog = screen.getByRole('dialog');
		expect(dialog).toHaveTextContent('icu4c');
		expect(dialog).toHaveTextContent('you will not be asked to authenticate');
		expect(calls('upgrade_brew')).toHaveLength(0);

		await fireEvent.click(within(dialog).getByRole('button', { name: /^Upgrade/ }));
		await settle();
		expect(calls('upgrade_brew').map(([, args]) => args)).toEqual([{ plans: [PLAN] }]);
	});

	it('opens no dialog without an answer from Homebrew', async () => {
		answers.preview_brew_upgrade = new Error('Homebrew could not download what it needs');
		await open(report([update('fzf')]));
		await choose('fzf');
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(calls('upgrade_brew')).toHaveLength(0);
	});

	it('says what would be built here, which can take hours', async () => {
		answers.preview_brew_upgrade = { ...PLAN, from_source: ['icu4c'] };
		await open(report([update('fzf')]));
		await choose('fzf');
		expect(screen.getByRole('dialog')).toHaveTextContent('no ready-made version of icu4c');
	});

	it('looks again after a failure: Homebrew may have upgraded some of them', async () => {
		answers.preview_brew_upgrade = PLAN;
		answers.upgrade_brew = new Error('Homebrew stopped with exit status: 1');
		await open(report([update('fzf')]));
		await choose('fzf');
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Upgrade/ }));
		await settle();
		expect(calls('scan_updates')).toHaveLength(2);
	});

	it('offers neither a pinned package nor CLeanux itself', async () => {
		await open(report([update('starship', { pinned: true }), update('cleanux', { kind: 'cask', new_version: '1.3.1' })]));
		expect(screen.queryByRole('checkbox')).toBeNull();
		expect(screen.getByText(/version you pinned: starship/)).toBeInTheDocument();
		expect(screen.getByText(/brew upgrade --cask cleanux/)).toBeInTheDocument();
	});

	it('does not read an error as "up to date"', async () => {
		const failed = report([], 'cannot read Homebrew\'s list of updates: EOF');
		await open(failed);
		expect(screen.queryByText('Up to date')).toBeNull();
		expect(screen.getByText('Homebrew could not be read')).toBeInTheDocument();
		expect(failedUpdateManagers(failed)).toContain('Homebrew');
	});

	it('counts on Home only what can be upgraded', () => {
		expect(updatePartsFor(report([update('fzf'), update('starship', { pinned: true })]))).toEqual({ brew: 1 });
	});
});

describe('Installed', () => {
	async function openUninstall(which: InstalledApp) {
		answers.scan_brew_apps = [which];
		render(InstalledView);
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: new RegExp(`Uninstall.*${which.name}`) }));
		await settle();
		return screen.getByRole('dialog');
	}

	it('says every version that goes, and sends back the versions it showed', async () => {
		answers.uninstall_brew_package = 'Uninstalled gh';
		const dialog = await openUninstall(app('gh', { versions: ['2.82', '2.83'] }));
		expect(dialog).toHaveTextContent('Every installed version goes: 2.82, 2.83.');
		await fireEvent.click(within(dialog).getByRole('button', { name: /^Uninstall/ }));
		await settle();
		expect(calls('uninstall_brew_package').map(([, args]) => args)).toEqual([
			{ kind: 'formula', name: 'gh', versions: ['2.82', '2.83'] }
		]);
	});

	it.each([
		['node', { needed_by: ['pnpm', 'yarn'] }, 'Other packages need it: pnpm, yarn.'],
		['starship', { pinned: true }, 'brew unpin starship'],
		['cleanux', { kind: 'cask', own: true }, 'brew uninstall --cask cleanux']
	] as [string, Partial<BrewDetails>, string][])('says why %s cannot go from here, and does not try', async (name, details, reason) => {
		const dialog = await openUninstall(app(name, details));
		expect(dialog).toHaveTextContent(reason);
		const confirm = within(dialog).queryByRole('button', { name: /^Uninstall/ });
		if (confirm) {
			expect(confirm).toBeDisabled();
			await fireEvent.click(confirm);
			await settle();
		}
		expect(calls('uninstall_brew_package')).toHaveLength(0);
	});

	const flatpak = (name: string): InstalledApp => ({ ...app(name), id: `flatpak:user:${name}`, source: 'flatpak', installation: 'user', brew: null });
	/** A Homebrew that has not answered yet, and the way to make it answer. */
	function slowBrew() {
		let answer!: { resolve: (apps: InstalledApp[]) => void; reject: (why: string) => void };
		answers.scan_brew_apps = new Promise<InstalledApp[]>((resolve, reject) => (answer = { resolve, reject }));
		return answer;
	}
	const names = () => screen.getAllByRole('button', { name: /^Uninstall .*…$/ }).map((button) => button.getAttribute('aria-label'));

	it('shows the rest at once, however long Homebrew takes, and then puts its programs in order', async () => {
		answers.scan_installed_apps = [flatpak('Zed'), flatpak('Boxes')];
		const brew = slowBrew();
		render(InstalledView);
		await settle();
		expect(names()).toEqual(['Uninstall Boxes…', 'Uninstall Zed…']);

		brew.resolve([app('fzf')]);
		await settle();
		expect(names()).toEqual(['Uninstall Boxes…', 'Uninstall fzf…', 'Uninstall Zed…']);
	});

	it('does not say there is nothing while Homebrew has yet to answer', async () => {
		const brew = slowBrew();
		render(InstalledView);
		await settle();
		expect(screen.getByRole('status', { name: 'Reading installed applications' })).toBeInTheDocument();
		expect(screen.queryByText(/No source answered/)).toBeNull();

		brew.resolve([app('fzf')]);
		await settle();
		expect(names()).toEqual(['Uninstall fzf…']);
	});

	it('says that Homebrew could not be read, beside what could, and tries it alone again', async () => {
		answers.scan_installed_apps = [flatpak('Boxes')];
		answers.scan_brew_apps = new Error('Homebrew stopped with exit status: 1');
		render(InstalledView);
		await settle();
		expect(names()).toEqual(['Uninstall Boxes…']);
		expect(screen.getByText('Homebrew could not be read')).toBeInTheDocument();

		answers.scan_brew_apps = [app('fzf')];
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await settle();
		expect(screen.queryByText('Homebrew could not be read')).toBeNull();
		expect(names()).toEqual(['Uninstall Boxes…', 'Uninstall fzf…']);
		expect(calls('scan_installed_apps')).toHaveLength(1);
	});

	it('reads both again on Refresh, and only Homebrew after one of its packages goes', async () => {
		answers.scan_installed_apps = [flatpak('Boxes')];
		answers.scan_brew_apps = [app('fzf')];
		const { component } = render(InstalledView);
		await settle();
		await component.rescan();
		expect([calls('scan_installed_apps').length, calls('scan_brew_apps').length]).toEqual([2, 2]);

		answers.uninstall_brew_package = 'Uninstalled fzf';
		await fireEvent.click(screen.getByRole('button', { name: 'Uninstall fzf…' }));
		await settle();
		answers.scan_brew_apps = [];
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Uninstall/ }));
		await settle();
		expect(names()).toEqual(['Uninstall Boxes…']);
		expect([calls('scan_installed_apps').length, calls('scan_brew_apps').length]).toEqual([2, 3]);
	});

	it('does not ask Homebrew where there is none', async () => {
		answers.package_managers_available = { ...MACHINE, flatpak: true, brew: false };
		render(InstalledView);
		await settle();
		expect(calls('scan_brew_apps')).toHaveLength(0);
	});

	it('says in the header that the count is still growing', () => {
		expect(installedLineFor([flatpak('Boxes')], true)).toMatch(/^1 application.*Reading Homebrew…$/);
		expect(installedLineFor([], true)).toBe('Reading Homebrew…');
		expect(installedLineFor([flatpak('Boxes')])).not.toContain('Reading');
	});

	it('is found by what it does, since the name seldom says', () => {
		expect(filterInstalled([app('fzf')], 'fuzzy', 'all').map(({ name }) => name)).toEqual(['fzf']);
		expect(brewRefusal(app('fzf'))).toBeNull();
	});
});

describe('Cleaner', () => {
	const PREVIEW = {
		items: [
			{ kind: 'download', path: '/home/sam/.cache/Homebrew/downloads/llvm.tar.gz', files_inside: null, size_bytes: 482_000_000 },
			{ kind: 'oldVersion', path: '/home/linuxbrew/.linuxbrew/Cellar/gh/2.82', files_inside: null, size_bytes: 57_000_000 }
		]
	};

	it('lists what goes, asks, and sends back the list that was on screen', async () => {
		answers.scan_brew_cleanup = PREVIEW;
		answers.clean_brew = { freed_bytes: 539_000_000, left: [], problem: null };
		render(PackagesView);
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: 'Clean Homebrew' }));
		const dialog = screen.getByRole('dialog');
		expect(dialog).toHaveTextContent('llvm');
		expect(dialog).toHaveTextContent('2.82');
		expect(calls('clean_brew')).toHaveLength(0);

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
		await settle();
		expect(calls('clean_brew').map(([, args]) => args)).toEqual([{ shown: PREVIEW }]);
		expect(calls('scan_brew_cleanup')).toHaveLength(2);
	});

	it('does not ask Homebrew where there is none', async () => {
		answers.package_managers_available = { ...MACHINE, brew: false };
		render(PackagesView);
		await settle();
		expect(calls('scan_brew_cleanup')).toHaveLength(0);
	});
});
