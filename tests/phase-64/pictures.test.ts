/**
 * Phase 64 — a picture and the list under it are one control.
 *
 * Pressing a piece of the slab ticks its row and ticking a row lifts its piece; pressing a tile
 * finds its row. The drawing itself is a canvas, so a stub with one button per piece stands in for
 * it here: what is checked is the wiring, and that a picture never does more than the list would.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DanglingVolume, DiskEntry, InstalledApp, UnusedImage } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('../../src/lib/DiskSlab.svelte', async () => ({ default: (await import('./stubs/SlabStub.svelte')).default, rememberSlab: vi.fn() }));
vi.mock('../../src/lib/AppMosaic.svelte', async () => ({ default: (await import('./stubs/AppMosaicStub.svelte')).default }));

const CleanerStage = (await import('../../src/lib/CleanerStage.svelte')).default;
const DockerCleanupCard = (await import('../../src/lib/DockerCleanupCard.svelte')).default;
const InstalledView = (await import('../../src/lib/InstalledView.svelte')).default;
const { cleanerStage } = await import('../../src/lib/stores/cleanerStage.svelte');
const { diskShape } = await import('../../src/lib/stores/diskShape.svelte');
const { cleanupScan, resetScanStores } = await import('../../src/lib/stores/scans.svelte');

const GB = 1024 ** 3;
const DISK = {
	mount_point: '/',
	source: '/dev/x',
	fs_type: 'ext4',
	medium_label: 'SSD',
	capacity: { total_bytes: 100 * GB, used_bytes: 60 * GB, available_bytes: 40 * GB }
};
const file = (name: string, gb: number) => ({ name, path: `/tmp/fixture/${name}`, size_bytes: gb * GB, original_path: null, deleted_at: null });
const piece = (id: string) => document.querySelector<HTMLElement>(`[data-piece="${id}"]`)!;

function answer(commands: Record<string, (args: { path: string }) => unknown>) {
	invoke.mockImplementation((command: string, args: { path: string }) =>
		command in commands ? Promise.resolve(commands[command](args)) : Promise.reject(`unexpected command ${command}`)
	);
}
const asked = (command: string) => invoke.mock.calls.filter(([name]) => name === command);

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
	diskShape.reset();
	cleanerStage.selected = new Set();
	cleanerStage.hot = null;
	cleanerStage.toggle = null;
});

describe('the slab at the head of the Cleaner', () => {
	const mount = async (section: string) => {
		answer({ list_filesystems: () => [DISK], last_disk_scan: () => null });
		cleanupScan.result = { cache: [file('a', 2)], trash: [file('b', 1)], apt_archives: [] };
		const onNavigate = vi.fn();
		render(CleanerStage, { props: { section, onNavigate } });
		return { onNavigate, slab: await screen.findByTestId('slab') };
	};

	it('is inside the slice on a tab that lists files, and a piece ticks its row', async () => {
		const { slab, onNavigate } = await mount('cache');
		expect(slab.dataset.view).toBe('slice');
		const toggle = vi.fn();
		cleanerStage.toggle = toggle;
		const id = slab.querySelector<HTMLElement>('[data-piece]')!.dataset.piece!;
		await fireEvent.click(piece(id));
		expect(toggle).toHaveBeenCalledWith([id]);
		expect(onNavigate).not.toHaveBeenCalled();
	});

	it('lifts what the list has ticked and lights what either points at', async () => {
		const { slab } = await mount('cache');
		const id = slab.querySelector<HTMLElement>('[data-piece]')!.dataset.piece!;
		cleanerStage.selected = new Set([id]);
		cleanerStage.hot = id;
		flushSync();
		expect(piece(id).dataset.lifted).toBe('true');
		expect(slab.dataset.hot).toBe(id);
		await fireEvent.pointerLeave(piece(id));
		expect(cleanerStage.hot).toBeNull();
	});

	it('stands back where the rows are packages, and is a way to the files', async () => {
		const { slab, onNavigate } = await mount('packages');
		expect(slab.dataset.view).toBe('disk');
		await fireEvent.click(slab.querySelector('[data-band]')!);
		expect(onNavigate).toHaveBeenCalled();
	});

	it('starts no disk scan to draw itself', async () => {
		await mount('cache');
		expect(asked('last_disk_scan')).toHaveLength(1);
		expect(new Set(invoke.mock.calls.map(([name]) => name))).toEqual(new Set(['list_filesystems', 'last_disk_scan']));
	});

	it('draws nothing while the size of the disk is unknown', async () => {
		invoke.mockRejectedValue('no mount table');
		render(CleanerStage, { props: { section: 'cache' } });
		await waitFor(() => expect(asked('list_filesystems')).toHaveLength(1));
		expect(screen.queryByTestId('slab')).toBeNull();
	});
});

describe('what the slab knows about the disk in use', () => {
	const folder = (path: string, gb: number) => ({ path, name: path, kind: 'directory', disk_bytes: gb * GB, child_count: 3, excluded_from_total: false }) as DiskEntry;
	const scan = (complete: boolean) => ({ summary: { root: '/' }, complete, level: { entry: folder('/', 60), breadcrumb: [], children: [folder('/home', 40), folder('/usr', 20)] } });

	it('steps through a folder that is all there is in its parent', async () => {
		answer({
			last_disk_scan: () => scan(true),
			disk_children: ({ path }) => ({ children: path === '/home' ? [folder('/home/ann', 39.5)] : [folder(`${path}/one`, 10), folder(`${path}/two`, 9)] })
		});
		await diskShape.read();
		expect(diskShape.inside.get('/home')?.map((entry) => entry.path)).toEqual(['/home/ann/one', '/home/ann/two']);
		expect(new Set(invoke.mock.calls.map(([name]) => name))).toEqual(new Set(['last_disk_scan', 'disk_children']));
	});

	it('asks for nothing more about a scan that was cut short', async () => {
		answer({ last_disk_scan: () => scan(false) });
		await diskShape.read();
		expect(asked('disk_children')).toHaveLength(0);
		expect(diskShape.inside.size).toBe(0);
	});

	it('is empty, not broken, when there is no scan to read', async () => {
		invoke.mockRejectedValue('gone');
		await diskShape.read();
		expect(diskShape.scan).toBeNull();
	});
});

describe('the slab on Containers', () => {
	const volume = { name: 'vol-a', driver: 'local', mountpoint: '/x', size_bytes: 3 * GB } as DanglingVolume;
	const image = { id: 'sha256:abc', tags: ['app:1'], size_bytes: 2 * GB, shared_bytes: 0, exclusive_bytes: 2 * GB, dangling: false, created_epoch: 0 } as UnusedImage;
	const mount = () => {
		const props = {
			reclaimable: { volumes: [volume, { ...volume, name: 'vol-b', size_bytes: null }], images: [image], build_cache: { entries: [], reclaimable_bytes: GB, in_use_bytes: 0 }, sizes_unknown: 1 },
			loading: false,
			onScan: vi.fn(),
			onRequestRemove: vi.fn(),
			onRequestPrune: vi.fn()
		};
		render(DockerCleanupCard, { props: props as never });
		return props;
	};

	it('is as large as what is known, and has no piece for a volume of unknown size', () => {
		mount();
		expect(Number(screen.getByTestId('slab').dataset.total)).toBe(6 * GB);
		expect(piece('volumes:vol-a')).not.toBeNull();
		expect(piece('volumes:vol-b')).toBeNull();
	});

	it('ticks the row of the piece that is pressed, and removes nothing', async () => {
		const props = mount();
		await fireEvent.click(piece('volumes:vol-a'));
		expect(piece('volumes:vol-a').dataset.lifted).toBe('true');
		await fireEvent.click(piece('images:sha256:abc'));
		expect(piece('images:sha256:abc').dataset.lifted).toBe('true');
		await fireEvent.click(piece('volumes:vol-a'));
		expect(piece('volumes:vol-a').dataset.lifted).toBe('false');
		expect(props.onRequestRemove).not.toHaveBeenCalled();
		expect(props.onRequestPrune).not.toHaveBeenCalled();
	});

	it('asks before the build cache, like its button does', async () => {
		const props = mount();
		await fireEvent.click(piece('build:cache'));
		expect(props.onRequestPrune).toHaveBeenCalledOnce();
	});
});

describe('the mosaic on Installed', () => {
	const app = (id: string, name: string, size_bytes: number) =>
		({ id, name, source: 'apt', identifier: name.toLowerCase(), architecture: 'amd64', version: '1', size_bytes, icon_data_uri: null, installation: null, manually_installed: true, shares_package_with: [] }) as unknown as InstalledApp;
	const mount = async () => {
		answer({
			package_managers_available: () => ({ flatpak: false, snap: false, dnf: false, pacman: false, dpkg: true }),
			scan_installed_apps: () => [app('apt:a', 'Alpha', GB), app('apt:b', 'Beta', 2 * GB)]
		});
		const view = render(InstalledView);
		await screen.findByTestId('mosaic');
		return view;
	};
	const row = (id: string) => document.querySelector<HTMLElement>(`tr[data-app="${id}"]`)!;

	it('finds the row of the tile that is pressed, and uninstalls nothing', async () => {
		Element.prototype.scrollIntoView = vi.fn();
		await mount();
		await fireEvent.click(document.querySelector('[data-tile="apt:a"]')!);
		expect(row('apt:a').contains(document.activeElement)).toBe(true);
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('lights the tile of the row under the pointer', async () => {
		await mount();
		await fireEvent.pointerEnter(row('apt:b'));
		expect(screen.getByTestId('mosaic').dataset.hot).toBe('apt:b');
	});

	it('shows only what the search left in the table', async () => {
		const { rerender } = await mount();
		await rerender({ search: 'alph' });
		expect([...document.querySelectorAll<HTMLElement>('[data-tile]')].map((tile) => tile.dataset.tile)).toEqual(['apt:a']);
	});
});
