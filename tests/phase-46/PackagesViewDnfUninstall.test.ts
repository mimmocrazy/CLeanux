/**
 * Phase 46 — confirming an uninstall on a dnf-sourced row.
 *
 * Updated in place by Phase 47: `Action::UninstallDnfPackage` now exists, so confirming a
 * dnf row calls `uninstall_dnf_package` with the app's plain rpm name, same as apt/snap
 * call their own commands. `tests/phase-4/PackagesView.test.ts` covers the apt/snap
 * confirm-and-remove flow; this file covers the dnf-specific command/argument wiring.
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

const DNF_APP: InstalledApp = {
	id: 'dnf:org.gnome.Calculator',
	name: 'Calculator',
	source: 'dnf',
	identifier: 'gnome-calculator',
	architecture: null,
	version: '1:45.0-1.fc40',
	size_bytes: 2_400_000,
	icon_data_uri: null,
	installation: null,
	manually_installed: null,
	shares_package_with: []
};

/** Phase 63: the uninstall sends back the list the dialog showed. */
const PLAN = { packages: ['gnome-calculator.x86_64'], blocked: null };

const AVAILABLE = { flatpak: false, snap: false, dnf: true, pacman: false, dpkg: false };

describe('PackagesView — Phase 47 dnf uninstall', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it('calls uninstall_dnf_package with the selector, then re-scans', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'package_managers_available') return Promise.resolve(AVAILABLE);
			if (command === 'scan_installed_apps') return Promise.resolve([DNF_APP]);
			if (command === 'preview_uninstall') return Promise.resolve(PLAN);
			if (command === 'uninstall_dnf_package') return Promise.resolve('Uninstalled gnome-calculator');
			return Promise.reject('unexpected command in this test');
		});
		render(InstalledView);

		await waitFor(() => expect(screen.getByText('Calculator')).toBeInTheDocument());

		await fireEvent.click(screen.getByRole('button', { name: 'Uninstall Calculator…' }));
		const dialog = await screen.findByRole('dialog');
		const verb = within(dialog).getByRole('button', { name: 'Uninstall' });
		await waitFor(() => expect(verb).toBeEnabled());
		await fireEvent.click(verb);

		await waitFor(() =>
			expect(screen.getByRole('status')).toHaveTextContent('Uninstalled gnome-calculator')
		);
		expect(invoke).toHaveBeenCalledWith('uninstall_dnf_package', {
			selector: 'gnome-calculator',
			confirmedRemovals: PLAN.packages
		});
	});

	it('shows the helper\'s refusal verbatim when it rejects the uninstall', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'package_managers_available') return Promise.resolve(AVAILABLE);
			if (command === 'scan_installed_apps') return Promise.resolve([DNF_APP]);
			if (command === 'preview_uninstall') return Promise.resolve(PLAN);
			if (command === 'uninstall_dnf_package')
				return Promise.reject('this package is protected and will not be uninstalled');
			return Promise.reject('unexpected command in this test');
		});
		render(InstalledView);

		await waitFor(() => expect(screen.getByText('Calculator')).toBeInTheDocument());

		await fireEvent.click(screen.getByRole('button', { name: 'Uninstall Calculator…' }));
		const dialog = await screen.findByRole('dialog');
		const verb = within(dialog).getByRole('button', { name: 'Uninstall' });
		await waitFor(() => expect(verb).toBeEnabled());
		await fireEvent.click(verb);

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'this package is protected and will not be uninstalled'
			)
		);
	});
});
