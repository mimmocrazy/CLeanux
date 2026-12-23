/**
 * Phase 13, Step 1 — regression check for the new shell: the custom titlebar renders,
 * and wrapping the tab content in `{#key tab}` + `transition:fade` for the crossfade
 * didn't break tab switching (covered end-to-end already by every other tab's own
 * tests; this only guards the new wrapper itself).
 */
import { render, screen, waitFor } from '@testing-library/svelte';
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

describe('App shell (Phase 13)', () => {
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
			// `Option<ScanResponse>` on the Rust side: null until something has actually been
			// measured. The catch-all below answers with a socket scan, which this command must
			// not inherit — a truthy non-scan here would be a result the view could not read.
			if (cmd === 'last_disk_scan') return Promise.resolve(null);
			// Same reasoning as above: this one really does answer with a list, and the folder
			// picker now maps over it rather than only reading its length.
			if (cmd === 'list_filesystems') return Promise.resolve([]);
			// Phase 23A scans Updates and Cleanable space on Home's mount, so the catch-all shape
			// below must not be handed to either — `HomeView` reads `.apt`/`.cache` off the result.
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

	it('renders the custom titlebar above the nav rail and content', async () => {
		render(App);

		expect(await screen.findByRole('button', { name: 'Close' })).toBeInTheDocument();
	});

	it('still switches tab content when the nav rail is clicked', async () => {
		render(App);
		await screen.findByRole('heading', { name: 'Home' });

		await fireEvent.click(screen.getByRole('button', { name: /Disk usage/ }));

		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Disk usage' })).toBeInTheDocument()
		);
	});
});
