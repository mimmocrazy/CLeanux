/**
 * Phase 61D — Disk in the 61C grammar, from the outside.
 *
 * - The selection lives in the shared ActionBar: absent until something is chosen, then
 *   "N items selected" with the verb. A partial scan still refuses the delete.
 * - A walk restored from earlier in the session names the folder it measured on the picker,
 *   and the header's Refresh re-measures that folder instead of doing nothing.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const DiskView = (await import('../../src/lib/DiskView.svelte')).default;

const FILESYSTEMS = [
	{ mount_point: '/', source: '/dev/x', fs_type: 'ext4', capacity: { total_bytes: 500, available_bytes: 100, used_bytes: 400 } },
	{ mount_point: '/mnt/data', source: '/dev/y', fs_type: 'btrfs', capacity: { total_bytes: 900, available_bytes: 300, used_bytes: 600 } },
];

function entry(name: string, path: string, bytes: number) {
	return {
		name,
		path,
		kind: 'directory',
		disk_bytes: bytes,
		apparent_bytes: bytes,
		entry_count: 3,
		unreadable: false,
		hard_linked: false,
		excluded_from_total: false,
		child_count: 1,
	};
}

function scan(root: string, complete = true) {
	const top = entry(root.split('/').pop() || root, root, 9_000_000);
	return {
		summary: {
			root,
			disk_bytes: 9_000_000,
			apparent_bytes: 9_000_000,
			entries_seen: 40,
			unreadable_count: 0,
			unreadable_examples: [],
			hard_links_deduplicated: 0,
			crossed_mounts_skipped: [],
			cancelled: !complete,
		},
		level: { entry: top, children: [entry('Downloads', `${root}/Downloads`, 4_000_000)], breadcrumb: [top] },
		complete,
	};
}

function respond(restored: unknown) {
	invoke.mockImplementation((command: string) => {
		switch (command) {
			case 'list_filesystems':
				return Promise.resolve(FILESYSTEMS);
			case 'last_disk_scan':
				return Promise.resolve(restored);
			case 'scan_disk':
				return Promise.resolve(restored);
			case 'disk_scan_progress':
				return Promise.resolve([0, 0]);
			default:
				return Promise.resolve(null);
		}
	});
}

const picker = () => screen.getByRole('combobox', { name: 'Folder to measure' });

it('ignores a folder opened on the old tree after a new scan', async () => {
	respond(scan('/mnt/data'));
	const { component } = render(DiskView);
	await screen.findByText('Downloads');
	let finish!: (level: ReturnType<typeof scan>['level']) => void;
	const old = scan('/mnt/data/Downloads');
	old.level.children[0].name = 'old-folder';
	const next = scan('/mnt/data');
	next.level.children[0].name = 'new-folder';
	invoke.mockImplementation((cmd: string) => {
		if (cmd === 'disk_children') return new Promise((resolve) => { finish = resolve; });
		if (cmd === 'scan_disk') return Promise.resolve(next);
		return Promise.resolve(null);
	});
	await fireEvent.click(screen.getByRole('button', { name: 'Downloads' }));
	component.rescan();
	await screen.findByText('new-folder');
	finish(old.level);
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(screen.queryByText('old-folder')).toBeNull();
	expect(screen.getByText('new-folder')).toBeInTheDocument();
});

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

describe('the selection bar', () => {
	it('is absent until an entry is chosen, then counts it and offers the delete', async () => {
		respond(scan('/home/tester'));
		render(DiskView);
		await screen.findByText('Downloads');
		expect(screen.queryByRole('region', { name: 'Selection' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Delete selected…' })).toBeNull();

		await fireEvent.click(screen.getByLabelText('Select Downloads'));
		const bar = await screen.findByRole('region', { name: 'Selection' });
		expect(within(bar).getByText('1 item selected')).toBeInTheDocument();
		expect((within(bar).getByRole('button', { name: 'Delete selected…' }) as HTMLButtonElement).disabled).toBe(false);
	});

	it('still refuses the delete after a cancelled walk', async () => {
		respond(scan('/home/tester', false));
		render(DiskView);
		await screen.findByText('Downloads');
		await fireEvent.click(screen.getByLabelText('Select Downloads'));
		const bar = await screen.findByRole('region', { name: 'Selection' });
		expect((within(bar).getByRole('button', { name: 'Delete selected…' }) as HTMLButtonElement).disabled).toBe(true);
	});
});

describe('a restored walk', () => {
	it('names the home folder on the picker when it measured home', async () => {
		respond(scan('/home/tester'));
		render(DiskView);
		await screen.findByText('Downloads');
		await waitFor(() => expect(picker()).toHaveTextContent('Home folder'));
	});

	it('names the mount point when it measured one', async () => {
		respond(scan('/mnt/data'));
		render(DiskView);
		await screen.findByText('Downloads');
		await waitFor(() => expect(picker()).toHaveTextContent('/mnt/data'));
	});

	it('lets the header Refresh re-measure that folder', async () => {
		respond(scan('/mnt/data'));
		const { component } = render(DiskView);
		await waitFor(() => expect(picker()).toHaveTextContent('/mnt/data'));
		component.rescan();
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_disk', { root: '/mnt/data' }));
	});

	it('leaves the placeholder alone when nothing was restored', async () => {
		respond(null);
		render(DiskView);
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('last_disk_scan'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('list_filesystems'));
		expect(picker()).toHaveTextContent('Select a folder');
	});
});
