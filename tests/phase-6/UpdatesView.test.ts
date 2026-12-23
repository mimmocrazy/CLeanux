/**
 * Phase 6 — the Updates tab.
 *
 * The load-bearing behaviours: nothing installs without the confirmation dialog, the preview
 * shown is apt's own simulation fetched for the exact operation, and the machine's own
 * automatic updates are stated on screen rather than left for the user to assume this app is
 * the only thing keeping them current.
 *
 * Phase 23A reversed Phase 18C's "nothing scans on mount" policy for this tab: the scan is
 * unprivileged and read-only, and a tab that opens knowing nothing about the machine it is
 * showing is worse than one that took a few seconds to fill in. The probe still happens first,
 * because it alone decides whether this tab has anything to offer.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Module-level stores outlive the components that read them, which is the point — and the
// reason a test must start from a known-empty one rather than inheriting the previous test's.
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const UpdatesView = (await import('../../src/lib/UpdatesView.svelte')).default;

const REPORT = {
	apt: [
		{
			name: 'curl',
			architecture: 'amd64',
			from_version: '8.5.0-1',
			to_version: '8.5.0-2',
			origin: 'resolute-security',
			security: true,
			status: 'ready'
		},
		{
			name: 'software-properties-common',
			architecture: 'all',
			from_version: '0.99.49',
			to_version: '0.99.50',
			origin: 'resolute-updates',
			security: false,
			status: { phased: { percent: 10 } }
		},
		{
			name: 'linux-generic',
			architecture: 'amd64',
			from_version: '7.0.0.28',
			to_version: '7.0.0.29',
			origin: 'resolute-updates',
			security: false,
			status: 'held_back'
		}
	],
	apt_available: true,
	snaps: [
		{
			name: 'firefox',
			version: '153.0-1',
			revision: '8664',
			size: '270MB',
			publisher: 'mozilla**',
			notes: '-'
		}
	],
	snap_available: true,
	snap_schedule: { timer: '00:00~24:00/4', last: 'today at 09:39', next: 'today at 16:41' },
	flatpaks: [
		{
			reference: 'com.obsproject.Studio',
			version: '32.3.0',
			branch: 'stable',
			installation: 'user'
		}
	],
	flatpak_available: true,
	context: {
		index_age_seconds: 7200,
		unattended_upgrades: true,
		reboot_required: false,
		reboot_required_by: []
	}
};

const SIMULATION = {
	install: ['curl'],
	remove: [],
	phased: ['software-properties-common'],
	held_back: ['linux-generic'],
	upgraded: 1,
	newly_installed: 0,
	to_remove: 0,
	not_upgraded: 2,
	parsed: true
};

function mockBackend(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return value instanceof Error ? Promise.reject(value.message) : Promise.resolve(value);
		}
		if (command === 'updates_available') return Promise.resolve(true);
		if (command === 'scan_updates') return Promise.resolve(REPORT);
		if (command === 'preview_upgrade') return Promise.resolve(SIMULATION);
		return Promise.resolve('done');
	});
}

/**
 * Waits for the report that Phase 23A's auto-scan fetches on mount.
 *
 * Nothing here clicks Refresh any more: mounting the view already starts `scan_updates`, so a
 * test that needs a report on screen only has to wait for it, the way the dashboard's own
 * auto-scan does. Tests that specifically exercise the Refresh button do so explicitly.
 */
async function waitForReport() {
	await waitFor(() => expect(screen.getByText('curl')).toBeInTheDocument());
}

describe('UpdatesView', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	// Phase 23A reversed 18C's policy for this tab: the probe still comes first, because it
	// alone decides whether there is anything to offer, but the scan itself now follows
	// automatically rather than waiting for a click.
	it('probes for a package manager on mount, then scans automatically', async () => {
		mockBackend();
		render(UpdatesView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('updates_available'));
		await waitForReport();
		expect(invoke.mock.calls.filter(([command]) => command === 'scan_updates')).toHaveLength(1);
	});

	it('scans nothing automatically when no package manager was found', async () => {
		mockBackend({ updates_available: false });
		render(UpdatesView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('updates_available'));
		expect(invoke).not.toHaveBeenCalledWith('scan_updates');
	});

	it('re-scans when the header asks it to, on top of the automatic scan', async () => {
		// Phase 61D: the re-read moved to the page header's Refresh, which calls `rescan()`;
		// the apt card's own "Refresh index…" downloads the lists and is tested below.
		mockBackend();
		const { component } = render(UpdatesView);
		await waitForReport();

		await component.rescan();

		await waitFor(() =>
			expect(invoke.mock.calls.filter(([command]) => command === 'scan_updates')).toHaveLength(2)
		);
		expect(invoke).not.toHaveBeenCalledWith('refresh_apt_index');
	});

	it('says so plainly on a machine with no package manager', async () => {
		mockBackend({ updates_available: false });
		render(UpdatesView);

		await waitFor(() =>
			expect(screen.getByText(/no supported package manager/i)).toBeInTheDocument()
		);
		expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();
	});

	it('states what the machine already does on its own', async () => {
		// The whole reason this section exists: on a stock Ubuntu, most of this installs itself
		// whether or not CLeanux is running, and a tool that implied otherwise would be taking
		// credit for work it did not do. It sits under the list it is about: apt's
		// facts on the apt tab, snapd's schedule on the snap tab (next test).
		mockBackend();
		render(UpdatesView);
		await waitForReport();

		expect(screen.getByText(/refreshed 2 hours ago/i)).toBeInTheDocument();
		expect(screen.getByText(/installs itself without CLeanux/i)).toBeInTheDocument();
	});

	it('says so again on the snap card, since the pill puts it on its own screen', async () => {
		// Phase 24I: apt/snap/flatpak are now separate pills (`activeTab`) rather than three
		// cards stacked on one scroll, and the snap card is the one that says when snapd acts.
		mockBackend();
		render(UpdatesView, { props: { activeTab: 'snap' } });
		await waitFor(() => expect(screen.getByText('firefox')).toBeInTheDocument());

		expect(screen.getAllByText(/next at today at 16:41/i).length).toBeGreaterThan(0);
	});

	it('reports a pending restart and names the packages that asked for it', async () => {
		mockBackend({
			scan_updates: {
				...REPORT,
				context: {
					...REPORT.context,
					reboot_required: true,
					reboot_required_by: ['linux-image-7.0.0-29-generic']
				}
			}
		});
		render(UpdatesView);
		await waitForReport();

		expect(screen.getByText(/restart is needed/i)).toBeInTheDocument();
		expect(screen.getByText(/linux-image-7\.0\.0-29-generic/)).toBeInTheDocument();
	});

	it('says the index age is unknown rather than showing a zero', async () => {
		mockBackend({
			scan_updates: { ...REPORT, context: { ...REPORT.context, index_age_seconds: null } }
		});
		render(UpdatesView);
		await waitForReport();

		expect(screen.getByText(/never refreshed/i)).toBeInTheDocument();
	});

	it('fetches the simulation for the exact operation before opening the dialog', async () => {
		mockBackend();
		render(UpdatesView);
		await waitForReport();

		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade all ready…' }));

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('preview_upgrade', { names: [] }));
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		expect(invoke).not.toHaveBeenCalledWith('upgrade_apt_all');
	});

	it('installs nothing when the dialog is cancelled', async () => {
		mockBackend();
		render(UpdatesView);
		await waitForReport();

		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade all ready…' }));
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
		expect(invoke).not.toHaveBeenCalledWith('upgrade_apt_all');
	});

	it('upgrades only after confirmation, then re-scans', async () => {
		mockBackend();
		render(UpdatesView);
		await waitForReport();

		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade all ready…' }));
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade' }));

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('upgrade_apt_all'));
		await waitFor(() =>
			expect(invoke.mock.calls.filter(([command]) => command === 'scan_updates')).toHaveLength(2)
		);
	});

	it('sends only the selected packages when a selection is upgraded', async () => {
		mockBackend();
		render(UpdatesView);
		await waitForReport();

		// Phase 31N added a master Select-All checkbox ahead of each group's rows: index 0 is
		// the "Ready to install" group's master, index 1 is curl's own row checkbox.
		await fireEvent.click(screen.getAllByRole('checkbox')[1]);
		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade selected…' }));

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('preview_upgrade', { names: ['curl'] })
		);
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade' }));

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('upgrade_apt_selected', { names: ['curl'] })
		);
	});

	it('refreshing the index installs nothing and needs no preview', async () => {
		// Phase 61D: the card's button is "Refresh index…" again — the header's Refresh is the
		// plain re-read, so the two are now worded apart.
		mockBackend();
		render(UpdatesView);
		await waitForReport();

		await fireEvent.click(screen.getByRole('button', { name: 'Refresh index…' }));

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('refresh_apt_index'));
		expect(invoke).not.toHaveBeenCalledWith('preview_upgrade', expect.anything());
		expect(invoke).not.toHaveBeenCalledWith('upgrade_apt_all');
	});

	it('routes the user Flatpak installation around the helper', async () => {
		mockBackend();
		render(UpdatesView, { props: { activeTab: 'flatpak' } });
		await waitFor(() => expect(screen.getByText(/com\.obsproject\.Studio/)).toBeInTheDocument());

		await fireEvent.click(screen.getByRole('button', { name: 'Update yours…' }));
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		expect(screen.getByText(/nothing will ask you to authenticate/i)).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Update' }));

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('update_flatpak_user'));
		expect(invoke).not.toHaveBeenCalledWith('update_flatpak_system');
	});

	it('surfaces the helper refusal instead of reporting success', async () => {
		// The removal guard's refusal arrives on this path. It is shown as the helper wrote it.
		mockBackend({
			upgrade_apt_all: new Error(
				'This upgrade would REMOVE 1 package(s): libfoo1. CLeanux will not remove software ' +
					'behind an update button, so nothing was changed.'
			)
		});
		render(UpdatesView);
		await waitForReport();

		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade all ready…' }));
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade' }));

		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/would REMOVE/));
	});

	it('opens the dialog saying the preview failed rather than proceeding without one', async () => {
		mockBackend({ preview_upgrade: new Error('apt could not be asked') });
		render(UpdatesView);
		await waitForReport();

		await fireEvent.click(screen.getByRole('button', { name: 'Upgrade all ready…' }));

		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		expect(screen.getByText(/could not be asked what this would do/i)).toBeInTheDocument();
		expect(invoke).not.toHaveBeenCalledWith('upgrade_apt_all');
	});
});
