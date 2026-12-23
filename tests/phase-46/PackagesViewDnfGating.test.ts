/**
 * Phase 46 — the `scan_installed_apps` gating fix.
 *
 * Before this phase `PackagesView` called `scan_installed_apps` unconditionally on mount,
 * which happened to be harmless only because apt/dpkg was the sole backend and always
 * assumed present. Now that dnf is a second, genuinely-absent-on-this-machine backend,
 * the call must be gated on real availability — see `PackagesView.svelte`'s `onMount`.
 * `tests/phase-4/PackagesView.test.ts` still covers the original two-manager probe/scan
 * pairing; this file adds the cases that gating introduces: dnf alone is enough to trigger
 * the scan, and every one of dpkg/dnf/pacman/snap/flatpak being false suppresses it.
 */
import { render, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

// Phase 61C: the installed-apps scan moved with the uninstaller to `InstalledView`.
const InstalledView = (await import('../../src/lib/InstalledView.svelte')).default;

const NONE_AVAILABLE = { flatpak: false, snap: false, dnf: false, pacman: false, dpkg: false };

describe('PackagesView — Phase 46 installed-apps gating', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it('scans installed apps when only dnf is available, apt/dpkg absent', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'package_managers_available') {
				return Promise.resolve({ ...NONE_AVAILABLE, dnf: true });
			}
			if (command === 'scan_installed_apps') return Promise.resolve([]);
			return Promise.reject('unexpected command in this test');
		});
		render(InstalledView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_installed_apps'));
	});

	it('never scans installed apps when no manager at all is available', async () => {
		invoke.mockImplementation((command: string) =>
			command === 'package_managers_available' ? Promise.resolve(NONE_AVAILABLE) : Promise.resolve([])
		);
		render(InstalledView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('package_managers_available'));
		expect(invoke).not.toHaveBeenCalledWith('scan_installed_apps');
	});
});
