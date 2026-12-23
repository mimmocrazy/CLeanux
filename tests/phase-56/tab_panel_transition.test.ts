/**
 * Phase 56 — the tab-switch stale-panel repaint bug.
 *
 * `{#key tab}` destroys and recreates its content on key change, but a Svelte *out*-transition
 * delays that destruction until the transition finishes — so the outgoing `.tab-panel` and the
 * incoming one coexist in the DOM for the transition's duration. On WebKitGTK that coexistence
 * window is what let the outgoing panel's last painted frame get stuck on screen (see
 * docs/phases/phase-56.md — not reproducible in jsdom, which has no paint pipeline; that part is
 * covered by tests/phase-56/manual-tab-repaint-smoketest.md instead).
 *
 * What jsdom *can* verify is the DOM-level precondition the bug depended on: with `App.svelte`'s
 * `.tab-panel` using `in:fade` instead of `transition:fade`, switching tabs must never leave two
 * `.tab-panel` nodes mounted at once — the outgoing one is destroyed synchronously with the key
 * change, not held alive for an outro.
 */
import { render, screen } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		minimize: vi.fn(),
		toggleMaximize: vi.fn(),
		close: vi.fn(),
		isMaximized: vi.fn().mockResolvedValue(false),
		onResized: vi.fn().mockResolvedValue(vi.fn())
	})
}));

describe('App shell (Phase 56): no stale tab-panel left mounted across a switch', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
		invoke.mockImplementation((cmd: string) => {
			if (cmd === 'scan_disk') {
				return Promise.resolve({
					summary: { unreadable_count: 0, total: 0, crossed_mounts_skipped: [] },
					level: null
				});
			}
			if (cmd === 'last_disk_scan') return Promise.resolve(null);
			if (cmd === 'list_filesystems') return Promise.resolve([]);
			if (cmd === 'scan_updates') {
				return Promise.resolve({
					apt: [],
					apt_available: false,
					snaps: [],
					snap_available: false,
					snap_schedule: { timer: null, last: null, next: null },
					flatpaks: [],
					flatpak_available: false,
					context: {
						index_age_seconds: null,
						unattended_upgrades: false,
						reboot_required: false,
						reboot_required_by: []
					}
				});
			}
			if (cmd === 'scan_cleanup') return Promise.resolve({ cache: [], trash: [], apt_archives: [] });
			return Promise.resolve({ groups: [], current_uid: 1000, has_inexact_memory: false });
		});
	});

	it('mounts only one .tab-panel immediately after switching tabs', async () => {
		render(App);
		await screen.findByRole('heading', { name: 'Home' });

		expect(document.querySelectorAll('.tab-panel')).toHaveLength(1);

		await fireEvent.click(screen.getByRole('button', { name: /Disk usage/ }));

		// No `waitFor` here on purpose: an out-transition would keep the outgoing Home panel
		// mounted alongside the incoming Disk-usage panel for the fade's duration, so this
		// assertion must hold in the same tick the click's state update is applied, not once
		// everything has settled.
		expect(document.querySelectorAll('.tab-panel')).toHaveLength(1);
		expect(screen.getByRole('heading', { name: 'Disk usage' })).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Home' })).not.toBeInTheDocument();
	});

	it('mounts only one .tab-panel across several rapid switches between distant tabs', async () => {
		render(App);
		await screen.findByRole('heading', { name: 'Home' });

		await fireEvent.click(screen.getByRole('button', { name: /Disk usage/ }));
		expect(document.querySelectorAll('.tab-panel')).toHaveLength(1);

		await fireEvent.click(screen.getByRole('button', { name: 'Applications' }));
		expect(document.querySelectorAll('.tab-panel')).toHaveLength(1);
		expect(screen.getByRole('heading', { name: 'Applications' })).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Home' }));
		expect(document.querySelectorAll('.tab-panel')).toHaveLength(1);
		expect(screen.getByRole('heading', { name: 'Home' })).toBeInTheDocument();
	});

	it('forces a reflow on .app-shell-clip when the incoming panel starts its fade (round 2)', async () => {
		// Round 1's reflow nudge targeted `.content`, several DOM levels below `.app-shell-clip`
		// -- the actual `clip-path` ancestor -- and the developer confirmed on a real WebKitGTK
		// build that the stale-panel symptom survived it, every time. `nudgeRepaint()` now
		// toggles `.app-shell-clip`'s own `clip-path` instead; jsdom can't observe the resulting
		// paint behavior, but it can confirm the mechanism actually reaches the right element.
		render(App);
		await screen.findByRole('heading', { name: 'Home' });

		const shell = document.querySelector('.app-shell-clip');
		expect(shell).not.toBeNull();
		const offsetHeightSpy = vi.spyOn(shell as HTMLElement, 'offsetHeight', 'get');

		await fireEvent.click(screen.getByRole('button', { name: /Disk usage/ }));

		expect(offsetHeightSpy).toHaveBeenCalled();
	});
});
