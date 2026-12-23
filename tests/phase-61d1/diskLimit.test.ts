/**
 * Phase 61D.1 — a huge folder no longer freezes the window.
 *
 * A level lists its biggest children only, and closes with one honest line for the rest: how
 * many, how big, and a way to see more. That line is not an entry — nothing on it can be ticked,
 * so the delete dialog can still only ever receive rows the person can point at.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DiskEntry, DiskLevel } from '../../src/lib/types';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const DiskTree = (await import('../../src/lib/DiskTree.svelte')).default;
const DiskView = (await import('../../src/lib/DiskView.svelte')).default;

function entry(name: string, bytes: number, overrides: Partial<DiskEntry> = {}): DiskEntry {
	return {
		name,
		path: `/home/tester/node_modules/${name}`,
		kind: 'directory',
		disk_bytes: bytes,
		apparent_bytes: bytes,
		entry_count: 3,
		unreadable: false,
		hard_linked: false,
		excluded_from_total: false,
		child_count: 0,
		...overrides,
	};
}

const NODE_MODULES = entry('node_modules', 900_000_000, { path: '/home/tester/node_modules', child_count: 5000 });

/** The first `shown` of 5,000 packages, biggest first, with the rest summed as the backend does. */
function capped(shown: number): DiskLevel {
	const all = Array.from({ length: 5000 }, (_, i) => entry(`pkg-${i}`, 5_000_000 - i * 900));
	const listed = all.slice(0, shown);
	const rest = all.slice(shown);
	return {
		entry: NODE_MODULES,
		children: listed,
		hidden: {
			count: rest.length,
			disk_bytes: rest.reduce((sum, e) => sum + e.disk_bytes, 0),
			apparent_bytes: rest.reduce((sum, e) => sum + e.apparent_bytes, 0),
		},
		breadcrumb: [NODE_MODULES],
	};
}

function renderTree(level: DiskLevel, onLoadMore = vi.fn()) {
	const onRequestDelete = vi.fn();
	render(DiskTree, {
		props: { level, complete: true, onOpen: vi.fn(), onExpand: vi.fn(), onLoadMore, onRequestDelete },
	});
	return { onLoadMore, onRequestDelete };
}

const entryCheckboxes = () => screen.getAllByRole('checkbox', { name: /^Select pkg-/ });

describe('a capped level', () => {
	it('draws the 200 biggest, not 5,000 rows', () => {
		renderTree(capped(200));
		expect(entryCheckboxes()).toHaveLength(200);
	});

	it('closes with how many are not drawn, and offers more', () => {
		renderTree(capped(200));
		expect(screen.getByText('4,800 smaller items')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Show 200 more' })).toBeInTheDocument();
	});

	it('Show more asks for the next page and draws it', async () => {
		const onLoadMore = vi.fn().mockResolvedValue(capped(400));
		renderTree(capped(200), onLoadMore);
		await fireEvent.click(screen.getByRole('button', { name: 'Show 200 more' }));
		expect(onLoadMore).toHaveBeenCalledWith('/home/tester/node_modules', 400);
		// Waits on the text and counts the rows once: polling 400 rows by role took longer than the
		// whole time limit on a busy machine.
		await screen.findByText('4,600 smaller items');
		expect(entryCheckboxes()).toHaveLength(400);
	});

	it('select all picks only the rows on screen, never the summed remainder', async () => {
		const { onRequestDelete } = renderTree(capped(200));
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
		const bar = await screen.findByRole('region', { name: 'Selection' });
		expect(within(bar).getByText('200 items selected')).toBeInTheDocument();
		await fireEvent.click(within(bar).getByRole('button', { name: 'Delete selected…' }));
		expect(onRequestDelete.mock.calls[0][0]).toHaveLength(200);
	});

	it('measures shares against the whole folder, remainder included', () => {
		renderTree(capped(200));
		const listed = capped(200).children.reduce((sum, e) => sum + e.disk_bytes, 0);
		const whole = listed + capped(200).hidden!.disk_bytes;
		const first = screen.getByRole('meter', { name: /^pkg-0 is/ });
		expect(Number(first.getAttribute('aria-valuenow'))).toBe(Math.round((5_000_000 / whole) * 100));
	});

	it('a level with nothing hidden has no closing line', () => {
		const level = capped(200);
		renderTree({ ...level, hidden: { count: 0, disk_bytes: 0, apparent_bytes: 0 } });
		expect(screen.queryByRole('button', { name: /more$/ })).toBeNull();
	});
});

describe('rebuildable folders', () => {
	it('say so beside the name, without selecting anything', () => {
		const level: DiskLevel = {
			entry: NODE_MODULES,
			children: [entry('node_modules', 9_000, { path: '/home/tester/app/node_modules' }), entry('Photos', 8_000)],
			breadcrumb: [NODE_MODULES],
		};
		renderTree(level);
		expect(screen.getAllByText('rebuildable')).toHaveLength(1);
		expect(screen.queryByRole('region', { name: 'Selection' })).toBeNull();
	});
});

describe('DiskView', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it('asks the backend for a larger page with the folder it is showing', async () => {
		const restored = {
			summary: {
				root: '/home/tester/node_modules',
				disk_bytes: 900_000_000,
				apparent_bytes: 900_000_000,
				entries_seen: 5000,
				unreadable_count: 0,
				unreadable_examples: [],
				hard_links_deduplicated: 0,
				crossed_mounts_skipped: [],
				cancelled: false,
			},
			level: capped(200),
			complete: true,
		};
		invoke.mockImplementation((command: string) => {
			if (command === 'last_disk_scan') return Promise.resolve(restored);
			if (command === 'list_filesystems') return Promise.resolve([]);
			if (command === 'disk_children') return Promise.resolve(capped(400));
			return Promise.resolve(null);
		});
		render(DiskView);
		await fireEvent.click(await screen.findByRole('button', { name: 'Show 200 more' }));
		expect(invoke).toHaveBeenCalledWith('disk_children', { path: '/home/tester/node_modules', limit: 400 });
	});
});
