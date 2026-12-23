/**
 * Phase 5 — the Startup tab.
 *
 * What matters here is what the view does *not* do: it must not scan on mount, and it must
 * not change anything without the confirmation dialog in between.
 *
 * Phase 31S split this one screen into two sub-tabs (`section="startup"` for login items,
 * `section="services"` for both systemd scopes) — each test below picks whichever section
 * actually carries the control it exercises, rather than relying on all three cards being on
 * screen at once the way the pre-31S single-screen layout allowed.
 *
 * Phase 61C: each row's verb is named for its row ("Disable Nextcloud…"), with the ellipsis that
 * says a confirmation follows; the dialog's own button is the bare "Disable".
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Module-level stores outlive the components that read them, which is the point — and the
// reason a test must start from a known-empty one rather than inheriting the previous test's.
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const StartupView = (await import('../../src/lib/StartupView.svelte')).default;

const REPORT = {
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
	user_units: [
		{
			id: 'syncthing.service',
			description: 'Syncthing',
			scope: 'user',
			state: 'enabled',
			active: true,
			fragment_path: '/usr/lib/systemd/user/syncthing.service',
			activation_ms: 120,
			triggered_by: [],
			required_by: [],
			protected: false
		}
	],
	system_units: [
		{
			id: 'cups.service',
			description: 'CUPS Scheduler',
			scope: 'system',
			state: 'enabled',
			active: true,
			fragment_path: '/usr/lib/systemd/system/cups.service',
			activation_ms: 412,
			triggered_by: ['cups.socket'],
			required_by: [],
			protected: false
		}
	]
};

function mockBackend(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) return Promise.resolve(overrides[command]);
		if (command === 'startup_available') return Promise.resolve(true);
		if (command === 'scan_startup') return Promise.resolve(REPORT);
		return Promise.resolve('done');
	});
}

/** Scans, then waits for the given card's own text to be on screen — 'Nextcloud' for the
 *  "startup" section, 'syncthing.service' for "services". */
async function scanAndWait(expectedText = 'Nextcloud') {
	await waitFor(() => expect(screen.getByText(expectedText)).toBeInTheDocument());
}

describe('StartupView', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it('scans automatically on mount if systemd exists', async () => {
		mockBackend();
		render(StartupView, { props: { section: 'startup' } });

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('startup_available'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_startup'));
	});

	it('says so plainly on a machine without systemd, instead of failing', async () => {
		mockBackend({ startup_available: false });
		render(StartupView, { props: { section: 'startup' } });

		await waitFor(() => expect(screen.getByText(/does not have systemd/i)).toBeInTheDocument());
		expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();
	});

	it('shows the login item after scanning, on the "startup" sub-tab', async () => {
		mockBackend();
		render(StartupView, { props: { section: 'startup' } });

		await scanAndWait('Nextcloud');
	});

	it('shows both systemd scopes after scanning, on the "services" sub-tab', async () => {
		mockBackend();
		render(StartupView, { props: { section: 'services' } });

		await scanAndWait('syncthing.service');

		expect(screen.getByText('syncthing.service')).toBeInTheDocument();
		expect(screen.getByText('cups.service')).toBeInTheDocument();
	});

	it('changes nothing until the confirmation is accepted', async () => {
		mockBackend();
		render(StartupView, { props: { section: 'startup' } });
		await scanAndWait('Nextcloud');

		await fireEvent.click(screen.getByRole('button', { name: 'Disable Nextcloud…' }));

		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		expect(invoke).not.toHaveBeenCalledWith('set_autostart_enabled', expect.anything());

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
		expect(invoke).not.toHaveBeenCalledWith('set_autostart_enabled', expect.anything());
	});

	it('sends the change only after confirmation, then re-scans', async () => {
		mockBackend();
		render(StartupView, { props: { section: 'startup' } });
		await scanAndWait('Nextcloud');

		await fireEvent.click(screen.getByRole('button', { name: 'Disable Nextcloud…' }));
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		// The dialog renders after the card, so its own Disable is the last one in the DOM.
		await fireEvent.click(screen.getAllByRole('button', { name: 'Disable' }).slice(-1)[0]);

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('set_autostart_enabled', {
				id: 'nextcloud.desktop',
				enabled: false
			})
		);
		// Two scans: the first one the user asked for, the second to prove the change landed.
		await waitFor(() =>
			expect(invoke.mock.calls.filter(([command]) => command === 'scan_startup')).toHaveLength(2)
		);
	});

	it('routes a system unit through the privileged command and a user unit around it', async () => {
		mockBackend();
		render(StartupView, { props: { section: 'services' } });
		await scanAndWait('syncthing.service');

		// Two row verbs: user unit, then system unit — in render order.
		const buttons = screen.getAllByRole('button', { name: /^Disable .+…$/ });
		await fireEvent.click(buttons[buttons.length - 1]);

		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		expect(screen.getByText(/you will be asked to authenticate/i)).toBeInTheDocument();

		await fireEvent.click(screen.getAllByRole('button', { name: 'Disable' }).slice(-1)[0]);

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('set_system_unit', {
				id: 'cups.service',
				enabled: false
			})
		);
		expect(invoke).not.toHaveBeenCalledWith('set_user_unit', expect.anything());
	});

	it('surfaces a failed change rather than reporting success', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'startup_available') return Promise.resolve(true);
			if (command === 'scan_startup') return Promise.resolve(REPORT);
			return Promise.reject('systemctl disable failed: unit not found');
		});
		render(StartupView, { props: { section: 'startup' } });
		await scanAndWait('Nextcloud');

		await fireEvent.click(screen.getByRole('button', { name: 'Disable Nextcloud…' }));
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		await fireEvent.click(screen.getAllByRole('button', { name: 'Disable' }).slice(-1)[0]);

		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/unit not found/));
	});
});
