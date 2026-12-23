/**
 * Phase 48 — the confirmation dialog for a pacman-sourced app.
 *
 * `tests/phase-33/UninstallConfirmDialog.test.ts` covers apt/snap/flatpak; this file adds
 * the pacman-only branch. Updated in place by Phase 49: a real `Action::UninstallPacmanPackage`
 * now exists, so this asserts real-uninstall behaviour — authentication is required, the same
 * as apt/snap/dnf, and the config-files-left-behind reassurance names pacman's own
 * `.pacsave`/`.pacnew` lifecycle rather than dpkg's residual-config concept. Mirrors
 * `tests/phase-46/UninstallConfirmDialogDnf.test.ts` as Phase 47 left it.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import UninstallConfirmDialog from '../../src/lib/UninstallConfirmDialog.svelte';
import type { InstalledApp } from '../../src/lib/types';

function pacmanApp(overrides: Partial<InstalledApp> = {}): InstalledApp {
	return {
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
		shares_package_with: [],
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		app: pacmanApp(),
		onCancel: vi.fn(),
		onConfirm: vi.fn(),
		...overrides
	};
}

describe('UninstallConfirmDialog — Phase 49 pacman apps', () => {
	it("says configuration files are left behind, via pacman's own lifecycle", () => {
		render(UninstallConfirmDialog, props());

		const note = screen.getByText(/Settings files you changed in \/etc are kept/);
		expect(note).toHaveTextContent(/with \.pacsave added to their name\. The others go with the package\./);
		// Markdown quoting is not a thing in a dialog: the reader would see the backticks.
		expect(note.textContent).not.toContain('`');
	});

	it('requires authentication for a pacman app, same as apt/snap/dnf', () => {
		render(UninstallConfirmDialog, props());

		expect(screen.getByText('You will be asked to authenticate.')).toBeInTheDocument();
		expect(
			screen.queryByText(
				'This is in your own home folder, so you will not be asked to authenticate.'
			)
		).not.toBeInTheDocument();
	});

	it('still lists shared packages for a pacman app, same as any other source', () => {
		render(
			UninstallConfirmDialog,
			props({ app: pacmanApp({ shares_package_with: ['Firefox ESR'] }) })
		);

		expect(screen.getByText('Firefox ESR')).toBeInTheDocument();
	});
});
