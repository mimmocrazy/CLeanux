/**
 * Phase 46 — the confirmation dialog for a dnf-sourced app.
 *
 * `tests/phase-33/UninstallConfirmDialog.test.ts` covers apt/snap/flatpak; this file adds
 * the dnf-only branch. Updated in place by Phase 47: a real `Action::UninstallDnfPackage`
 * now exists, so this asserts real-uninstall behaviour — authentication is required, the
 * same as apt and snap, and the config-files-left-behind reassurance names rpm's own
 * `.rpmsave`/`.rpmnew` lifecycle rather than dpkg's residual-config concept.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import UninstallConfirmDialog from '../../src/lib/UninstallConfirmDialog.svelte';
import type { InstalledApp } from '../../src/lib/types';

function dnfApp(overrides: Partial<InstalledApp> = {}): InstalledApp {
	return {
		id: 'dnf:gnome-calculator',
		name: 'Calculator',
		source: 'dnf',
		identifier: 'gnome-calculator',
		architecture: null,
		version: '1:45.0-1.fc40',
		size_bytes: 2_400_000,
		icon_data_uri: null,
		installation: null,
		manually_installed: null,
		shares_package_with: [],
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		app: dnfApp(),
		onCancel: vi.fn(),
		onConfirm: vi.fn(),
		...overrides
	};
}

describe('UninstallConfirmDialog — Phase 47 dnf apps', () => {
	it('says what happens to the settings files, in words', () => {
		render(UninstallConfirmDialog, props());

		const note = screen.getByText(/Settings files you changed in \/etc are kept/);
		expect(note).toHaveTextContent(/with \.rpmsave added to their name\. The others go with the package\./);
		// Markdown quoting is not a thing in a dialog: the reader would see the backticks.
		expect(note.textContent).not.toContain('`');
	});

	it('requires authentication for a dnf app, same as apt and snap', () => {
		render(UninstallConfirmDialog, props());

		expect(screen.getByText('You will be asked to authenticate.')).toBeInTheDocument();
		expect(
			screen.queryByText('This is in your own home folder, so you will not be asked to authenticate.')
		).not.toBeInTheDocument();
	});

	it('still lists shared packages for a dnf app, same as any other source', () => {
		render(
			UninstallConfirmDialog,
			props({ app: dnfApp({ shares_package_with: ['GNOME Calculator Applet'] }) })
		);

		expect(screen.getByText('GNOME Calculator Applet')).toBeInTheDocument();
	});
});
