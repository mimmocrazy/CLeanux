/**
 * Phase 48 — confirming an uninstall on a pacman-sourced row.
 *
 * Updated in place by Phase 49: `Action::UninstallPacmanPackage` now exists, so confirming a
 * pacman row calls `uninstall_pacman_package` with the app's plain pacman name, same as
 * apt/snap/dnf call their own commands. `tests/phase-4/PackagesView.test.ts` covers the
 * apt/snap confirm-and-remove flow; this file covers the pacman-specific command/argument
 * wiring — mirroring `tests/phase-46/PackagesViewDnfUninstall.test.ts` as Phase 47 left it.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { InstalledApp } from '../../src/lib/types';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

// Phase 61C: the uninstaller moved from Cleaner › Apps (`PackagesView`) to Applications ›
// Installed (`InstalledView`); the command wiring pinned here is unchanged.
const InstalledView = (await import('../../src/lib/InstalledView.svelte')).default;

const PACMAN_APP: InstalledApp = {
	id: 'pacman:firefox',
	name: 'Firefox',
	source: 'pacman',
	identifier: 'firefox',
	architecture: 'x86_64',
	version: '120.0-1',
	size_bytes: 523_456,
	icon_data_uri: null,
	installation: null,
	manually_installed: true,
	shares_package_with: []
};

const AVAILABLE = { flatpak: false, snap: false, dnf: false, pacman: true, dpkg: false };

describe('PackagesView — Phase 49 pacman uninstall', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it('calls uninstall_pacman_package with the selector, then re-scans', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'package_managers_available') return Promise.resolve(AVAILABLE);
			if (command === 'scan_installed_apps') return Promise.resolve([PACMAN_APP]);
			if (command === 'uninstall_pacman_package') return Promise.resolve('Uninstalled firefox');
			return Promise.reject('unexpected command in this test');
		});
		render(InstalledView);

		await waitFor(() => expect(screen.getByText('Firefox')).toBeInTheDocument());

		await fireEvent.click(screen.getByRole('button', { name: 'Uninstall Firefox…' }));
		const dialog = await screen.findByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Uninstall' }));

		await waitFor(() =>
			expect(screen.getByRole('status')).toHaveTextContent('Uninstalled firefox')
		);
		expect(invoke).toHaveBeenCalledWith('uninstall_pacman_package', {
			selector: 'firefox'
		});
	});

	it("shows the helper's refusal verbatim when it rejects the uninstall", async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'package_managers_available') return Promise.resolve(AVAILABLE);
			if (command === 'scan_installed_apps') return Promise.resolve([PACMAN_APP]);
			if (command === 'uninstall_pacman_package')
				return Promise.reject('this package is protected and will not be uninstalled');
			return Promise.reject('unexpected command in this test');
		});
		render(InstalledView);

		await waitFor(() => expect(screen.getByText('Firefox')).toBeInTheDocument());

		await fireEvent.click(screen.getByRole('button', { name: 'Uninstall Firefox…' }));
		const dialog = await screen.findByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Uninstall' }));

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'this package is protected and will not be uninstalled'
			)
		);
	});
});
