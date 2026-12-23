/**
 * Phase 31Q, item 2 — Disk starts scanning the moment a folder is picked.
 *
 * Before this phase, choosing a root from the `<Select>` only updated the pending value; a
 * separate click on `RefreshButton` was needed to actually walk it. `Select.svelte`'s `onChange`
 * fires only from user-driven `choose()` (click or keyboard), never on mount or
 * programmatically, so wiring the scan directly into `onChange` cannot fire on its own.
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
		root: '/mnt/data',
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
			name: 'data',
			path: '/mnt/data',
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

describe('DiskView: picking a folder starts the scan automatically', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it('shows the select-a-folder invitation before anything is picked', async () => {
		mockInvoke();
		render(DiskView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));
		expect(screen.getByText('Select a folder to analyze')).toBeInTheDocument();
		expect(
			screen.getByText(/the scan starts right away/i)
		).toBeInTheDocument();
	});

	it('calls scan_disk as soon as a filesystem is chosen, with no Refresh click', async () => {
		mockInvoke();
		render(DiskView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));

		const trigger = screen.getByRole('combobox', { name: 'Folder to measure' });
		await fireEvent.click(trigger);

		const option = await screen.findByRole('option', { name: '/mnt/data' });
		await fireEvent.click(option);

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('scan_disk', { root: '/mnt/data' })
		);
	});
});
