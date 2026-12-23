/**
 * Phase 64 follow-up — Updates reads in one direction.
 *
 * Five package managers used to draw five different lists, with their explanations and their
 * buttons above, beside and below the rows. They now share one: the same columns, a heading per
 * group with its count and its verb, and the facts about this machine after the list.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UpgradeList from '../../src/lib/UpgradeList.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { splitVersion } from '../../src/lib/versions';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const UpdatesView = (await import('../../src/lib/UpdatesView.svelte')).default;

describe('splitVersion: which part of the version is new', () => {
	it.each([
		['8.5.0-1', '8.5.0-2', '8.5.0-', '2'],
		// A shared digit is not a shared number: 50.9 to 50.10 changes the 10, not its zero.
		['50.9-1', '50.10-1', '50.', '10-1'],
		['1.19', '1.18', '1.', '18'],
		['2.0', '3.0', '', '3.0']
	])('%s to %s', (from, to, same, changed) => {
		expect(splitVersion(from, to)).toEqual({ same, changed });
	});

	it('points at nothing when the installed version is unknown or the same', () => {
		expect(splitVersion('', '1.2')).toEqual({ same: '', changed: '1.2' });
		expect(splitVersion(null, '1.2')).toEqual({ same: '', changed: '1.2' });
		expect(splitVersion('1.2', '1.2')).toEqual({ same: '', changed: '1.2' });
	});

	it('always gives back the whole version, even when the new one is the old one shortened', () => {
		for (const [from, to] of [['1.2.3', '1.2'], ['1.2-1ubuntu1', '1.2-1'], ['10', '1']]) {
			const { same, changed } = splitVersion(from, to);
			expect(same + changed).toBe(to);
			expect(changed).not.toBe('');
		}
	});
});

const GROUPS = [
	{
		key: 'ready',
		title: 'Ready to install',
		lines: [
			{ id: 'curl', name: 'curl', from: '8.5.0-1', to: '8.5.0-2', security: true, note: 'resolute-security' },
			{ id: 'bash', name: 'bash', from: '5.2', to: '5.3', note: 'resolute-updates' }
		]
	},
	{ key: 'held', title: 'Held back', caption: 'apt keeps these.', lines: [{ id: 'linux', name: 'linux', from: '7.0', to: '7.1' }] }
];

describe('UpgradeList', () => {
	it('draws the column names once, and a heading with its count over each group', () => {
		const { container } = render(UpgradeList, { scope: 'apt', groups: GROUPS, installed: true, noteLabel: 'Source' });

		expect(container.querySelectorAll('.headers')).toHaveLength(1);
		const ready = screen.getByRole('region', { name: 'Ready to install' });
		expect(within(ready).getByRole('heading', { name: 'Ready to install' })).toBeInTheDocument();
		expect(ready.querySelector('.fold-count')?.textContent).toBe('2');
		expect(within(ready).getAllByRole('listitem')).toHaveLength(2);
		expect(within(ready).getByText('Security')).toBeInTheDocument();
		expect(within(screen.getByRole('region', { name: 'Held back' })).getByText('apt keeps these.')).toBeInTheDocument();
	});

	it('offers no checkbox where the package manager cannot update only some', () => {
		render(UpgradeList, { scope: 'apt', groups: GROUPS });
		expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
	});

	it('reports which row, and which group, was ticked', async () => {
		const onToggle = vi.fn();
		const onToggleGroup = vi.fn();
		render(UpgradeList, { scope: 'apt', groups: GROUPS, selected: new Set(['curl']), onToggle, onToggleGroup });

		const ready = screen.getByRole('region', { name: 'Ready to install' });
		const [master, curl, bash] = within(ready).getAllByRole('checkbox') as HTMLInputElement[];
		expect(master.indeterminate).toBe(true);
		expect(curl.checked).toBe(true);
		await fireEvent.click(bash);
		await fireEvent.click(master);
		expect(onToggle).toHaveBeenCalledExactlyOnceWith('bash');
		expect(onToggleGroup).toHaveBeenCalledExactlyOnceWith('ready');
	});
});

const upgrade = (name: string) => ({
	name,
	architecture: 'amd64',
	from_version: '1.0-1',
	to_version: '1.0-2',
	origin: 'resolute-updates',
	security: false,
	status: 'ready'
});

const REPORT = {
	apt: [upgrade('curl')],
	apt_available: true,
	snaps: [{ name: 'firefox', version: '153.0-1', revision: '8664', size: '270MB', publisher: 'mozilla**', notes: '-' }],
	snap_available: true,
	snap_schedule: { timer: '00:00~24:00/4', last: 'today at 09:39', next: 'today at 16:41' },
	flatpaks: [],
	flatpak_available: true,
	pacman: [upgrade('glibc')],
	pacman_available: true,
	context: { index_age_seconds: 7200, unattended_upgrades: true, reboot_required: true, reboot_required_by: ['linux-image'] }
};

describe('UpdatesView: the order of the page', () => {
	beforeEach(() => {
		resetScanStores();
		invoke.mockReset();
		invoke.mockImplementation((command: string) =>
			Promise.resolve(command === 'updates_available' ? true : command === 'scan_updates' ? REPORT : 'done')
		);
	});

	const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

	it('puts a needed restart first, then the list, then the facts', async () => {
		render(UpdatesView);
		const row = await screen.findByText('curl');
		const restart = screen.getByText('A restart is needed to finish an earlier update.');
		const facts = screen.getByRole('region', { name: 'What this machine already does on its own' });

		expect(screen.getByText(/Asked for by linux-image\. Nothing will be restarted for you\./)).toBeInTheDocument();
		expect(before(restart, row)).toBe(true);
		expect(before(row, facts)).toBe(true);
	});

	it('keeps "Refresh index…" beside the sentence that says how old the index is', async () => {
		render(UpdatesView);
		await screen.findByText('curl');
		const facts = screen.getByRole('region', { name: 'What this machine already does on its own' });
		expect(within(facts).getByText(/refreshed 2 hours ago/i)).toBeInTheDocument();
		expect(within(facts).getByRole('button', { name: 'Refresh index…' })).toBeEnabled();
	});

	it('warns about a partial upgrade where pacman offers to refresh, and nowhere else', async () => {
		const { rerender } = render(UpdatesView, { props: { activeTab: 'pacman' } });
		await screen.findByText('glibc');
		expect(screen.getByText(/partial upgrade/i)).toBeInTheDocument();
		expect(screen.queryByText(/installs itself without CLeanux/i)).not.toBeInTheDocument();

		await rerender({ activeTab: 'snap' });
		await waitFor(() => expect(screen.getByText('firefox')).toBeInTheDocument());
		expect(screen.queryByText(/partial upgrade/i)).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Refresh index…' })).not.toBeInTheDocument();
	});
});
