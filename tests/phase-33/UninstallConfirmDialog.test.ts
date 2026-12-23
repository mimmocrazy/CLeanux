/**
 * Phase 33 — the confirmation step before anything is actually uninstalled.
 *
 * One dialog, three sources: what matters is that `needsAuthentication` matches
 * `PackageCleanupConfirmDialog`'s existing derivation (apt/snap always, flatpak only when
 * system-wide), that a shared-package warning lists every name it claims to, and that
 * neither button does anything but call back to the parent — the actual uninstall call is
 * `PackagesView`'s job, not this dialog's.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import UninstallConfirmDialog from '../../src/lib/UninstallConfirmDialog.svelte';
import type { InstalledApp } from '../../src/lib/types';

function app(overrides: Partial<InstalledApp> = {}): InstalledApp {
	return {
		id: 'apt:gnome-calculator',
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

function props(overrides: Record<string, unknown> = {}) {
	return {
		app: app(),
		onCancel: vi.fn(),
		onConfirm: vi.fn(),
		...overrides
	};
}

describe('UninstallConfirmDialog', () => {
	it('names the app being uninstalled', () => {
		render(UninstallConfirmDialog, props());

		expect(screen.getByText('Uninstall Calculator?')).toBeInTheDocument();
	});

	it('requires authentication for an apt package', () => {
		render(UninstallConfirmDialog, props({ app: app({ source: 'apt' }) }));

		expect(screen.getByText('You will be asked to authenticate.')).toBeInTheDocument();
	});

	it('requires authentication for a snap', () => {
		render(
			UninstallConfirmDialog,
			props({
				app: app({
					id: 'snap:brave',
					source: 'snap',
					identifier: 'brave',
					architecture: null
				})
			})
		);

		expect(screen.getByText('You will be asked to authenticate.')).toBeInTheDocument();
	});

	it('requires authentication for a system-wide flatpak', () => {
		render(
			UninstallConfirmDialog,
			props({
				app: app({
					id: 'flatpak:system:org.mozilla.firefox',
					source: 'flatpak',
					identifier: 'org.mozilla.firefox',
					architecture: null,
					installation: 'system'
				})
			})
		);

		expect(screen.getByText('You will be asked to authenticate.')).toBeInTheDocument();
	});

	it('does not require authentication for a user flatpak', () => {
		render(
			UninstallConfirmDialog,
			props({
				app: app({
					id: 'flatpak:user:org.mozilla.firefox',
					source: 'flatpak',
					identifier: 'org.mozilla.firefox',
					architecture: null,
					installation: 'user'
				})
			})
		);

		expect(
			screen.getByText('This is in your own home folder, so you will not be asked to authenticate.')
		).toBeInTheDocument();
	});

	it('lists every application sharing the package, when there are any', () => {
		render(
			UninstallConfirmDialog,
			props({
				app: app({ shares_package_with: ['LibreOffice Calc', 'LibreOffice Impress'] })
			})
		);

		expect(screen.getByText('LibreOffice Calc')).toBeInTheDocument();
		expect(screen.getByText('LibreOffice Impress')).toBeInTheDocument();
	});

	it('says nothing about shared applications when there are none', () => {
		render(UninstallConfirmDialog, props({ app: app({ shares_package_with: [] }) }));

		expect(screen.queryByText(/other application/)).not.toBeInTheDocument();
	});

	it('points an apt uninstall at the Configs tab for leftover configuration', () => {
		render(UninstallConfirmDialog, props({ app: app({ source: 'apt' }) }));

		expect(screen.getByText(/Cleaner → Configs/)).toBeInTheDocument();
	});

	it('notes that a snap removal takes its data with it', () => {
		render(
			UninstallConfirmDialog,
			props({
				app: app({
					id: 'snap:brave',
					source: 'snap',
					identifier: 'brave',
					architecture: null
				})
			})
		);

		expect(screen.getByText("The snap's data is removed along with it.")).toBeInTheDocument();
	});

	it('cancels without confirming', async () => {
		const p = props();
		render(UninstallConfirmDialog, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(p.onCancel).toHaveBeenCalledOnce();
		expect(p.onConfirm).not.toHaveBeenCalled();
	});

	it('confirms only on the Uninstall button', async () => {
		const p = props();
		render(UninstallConfirmDialog, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Uninstall' }));

		expect(p.onConfirm).toHaveBeenCalledOnce();
		expect(p.onCancel).not.toHaveBeenCalled();
	});
});
