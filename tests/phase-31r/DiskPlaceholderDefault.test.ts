/**
 * Phase 31R, item 3 — Disk Usage starts on a real unselected placeholder.
 *
 * Before this phase, the folder `<Select>` defaulted straight to `''` — Home folder's own
 * value — so the trigger read "Home folder" before anyone had picked anything, contradicting
 * the empty state's own "Select a folder to analyze" invitation and giving a first-time visitor
 * no cue that a choice was still waiting. The fix is a sentinel (`__unselected__`) distinct from
 * every real option, so *any* pick — including Home folder itself — is a change `Select` can
 * announce through `onChange`, and `RefreshButton` disabled until that first pick happens.
 * (Phase 61D: Refresh is the page header's now; `rescan()` is what does nothing before a pick.)
 *
 * `tests/phase-31q/DiskAutoScan.test.ts` already covers picking a *mounted filesystem* firing
 * `scan_disk` with no separate Refresh click; this file covers the placeholder default itself
 * and the Home-folder case that phase left uncovered (`root: null`, distinct from a mount
 * point's own path).
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const DiskView = (await import('../../src/lib/DiskView.svelte')).default;

// Phase 51: list_filesystems moved behind the shared, session-length `filesystemsScan` store,
// so — like every other ScanStore-backed view's tests — this file must clear it between tests,
// or a result cached by one test would make the next test's `invoke` mock go unread.
const { resetScanStores } = await import('../../src/lib/stores/scans.svelte');

const FILESYSTEMS = [
	{
		mount_point: '/mnt/data',
		source: '/dev/sdb1',
		fs_type: 'ext4',
		capacity: { total_bytes: 1000, available_bytes: 500, used_bytes: 500 },
		kind: 'SSD'
	}
];

const SCAN = {
	summary: {
		root: '',
		disk_bytes: 100,
		apparent_bytes: 100,
		entries_seen: 1,
		unreadable_count: 0,
		unreadable_examples: [],
		hard_links_deduplicated: 0,
		crossed_mounts_skipped: [],
		cancelled: false
	},
	level: {
		entry: {
			name: 'home',
			path: '/home/u',
			kind: 'directory',
			disk_bytes: 100,
			apparent_bytes: 100,
			entry_count: 0,
			unreadable: false,
			hard_linked: false
		},
		children: [],
		breadcrumb: []
	},
	complete: true
};

function mockInvoke() {
	invoke.mockImplementation((command: string) => {
		switch (command) {
			case 'list_filesystems':
				return Promise.resolve(FILESYSTEMS);
			case 'last_disk_scan':
				return Promise.resolve(null);
			case 'scan_disk':
				return Promise.resolve(SCAN);
			case 'disk_scan_progress':
				return Promise.resolve([0, 0]);
			default:
				return Promise.resolve(null);
		}
	});
}

describe('DiskView: no folder is pre-selected on mount', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it('shows the placeholder on the trigger, not "Home folder"', async () => {
		mockInvoke();
		render(DiskView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));

		const trigger = screen.getByRole('combobox', { name: 'Folder to measure' });
		expect(trigger).toHaveTextContent('Select a folder');
		expect(trigger).not.toHaveTextContent('Home folder');
	});

	it('never calls scan_disk on its own — mount only checks for a prior session scan', async () => {
		mockInvoke();
		render(DiskView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('last_disk_scan'));

		expect(invoke).not.toHaveBeenCalledWith('scan_disk', expect.anything());
	});

	// Phase 61D: Refresh is the header's, calling `rescan()` — which does nothing until a pick.
	it('re-measures nothing until a folder is picked', async () => {
		mockInvoke();
		const { component } = render(DiskView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));
		component.rescan();

		expect(invoke).not.toHaveBeenCalledWith('scan_disk', expect.anything());
	});

	it('lists the placeholder as its own option, ahead of Home folder and every mount point', async () => {
		mockInvoke();
		render(DiskView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));

		const trigger = screen.getByRole('combobox', { name: 'Folder to measure' });
		await fireEvent.click(trigger);

		const options = (await screen.findAllByRole('option')).map((el) => el.textContent?.trim());
		expect(options).toEqual(['Select a folder', 'Home folder', '/mnt/data']);
	});
});

describe('DiskView: choosing Home folder itself starts the scan', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it('calls scan_disk with { root: null } as soon as Home folder is picked, no Refresh click', async () => {
		mockInvoke();
		render(DiskView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));

		const trigger = screen.getByRole('combobox', { name: 'Folder to measure' });
		await fireEvent.click(trigger);

		const option = await screen.findByRole('option', { name: 'Home folder' });
		await fireEvent.click(option);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_disk', { root: null }));
	});

	it('re-measures the picked folder once Home folder has been picked', async () => {
		mockInvoke();
		const { component } = render(DiskView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));

		const trigger = screen.getByRole('combobox', { name: 'Folder to measure' });
		await fireEvent.click(trigger);
		const option = await screen.findByRole('option', { name: 'Home folder' });
		await fireEvent.click(option);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_disk', { root: null }));
		await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
		component.rescan();
		await waitFor(() =>
			expect(invoke.mock.calls.filter(([command]) => command === 'scan_disk')).toHaveLength(2)
		);
	});

	it('updates the trigger to read "Home folder" after the pick', async () => {
		mockInvoke();
		render(DiskView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));

		const trigger = screen.getByRole('combobox', { name: 'Folder to measure' });
		await fireEvent.click(trigger);
		const option = await screen.findByRole('option', { name: 'Home folder' });
		await fireEvent.click(option);

		await waitFor(() => expect(trigger).toHaveTextContent('Home folder'));
	});
});
