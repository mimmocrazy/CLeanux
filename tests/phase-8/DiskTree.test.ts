/**
 * Phase 8 — the listing itself.
 *
 * `DiskTree` renders one level and owns the selection. What is tested here is what the parent
 * cannot see: that a row whose size is not the whole story says so on the row, and that a
 * selection made in one folder cannot follow the user into another — a tick carried across a
 * navigation would put a path into the delete dialog that the user chose somewhere else.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import type { DiskEntry, DiskLevel } from '../../src/lib/types';

const DiskTree = (await import('../../src/lib/DiskTree.svelte')).default;

function entry(overrides: Partial<DiskEntry> = {}): DiskEntry {
	return {
		name: 'Downloads',
		path: '/home/tester/Downloads',
		kind: 'directory',
		disk_bytes: 4_000_000,
		apparent_bytes: 4_000_000,
		entry_count: 3,
		unreadable: false,
		hard_linked: false,
		excluded_from_total: false,
		child_count: 2,
		...overrides,
	};
}

const ROOT = entry({ name: 'tester', path: '/home/tester', child_count: 4 });

function level(children: DiskEntry[], node: DiskEntry = ROOT): DiskLevel {
	return { entry: node, children, breadcrumb: [ROOT] };
}

describe('rows explain a size that is not the whole story', () => {
	it('marks an unreadable folder', () => {
		render(DiskTree, {
			props: {
				level: level([entry({ name: 'locked', path: '/home/tester/locked', unreadable: true })]),
				complete: true,
				onOpen: vi.fn(),
				onExpand: vi.fn(),
				onRequestDelete: vi.fn(),
			},
		});

		expect(screen.getByText('unreadable')).toBeTruthy();
	});

	it('marks a folder on another filesystem', () => {
		render(DiskTree, {
			props: {
				level: level([
					entry({
						name: 'backup',
						path: '/home/tester/backup',
						kind: 'mount_point',
						disk_bytes: 0,
						excluded_from_total: true,
						child_count: 0,
					}),
				]),
				complete: true,
				onOpen: vi.fn(),
				onExpand: vi.fn(),
				onRequestDelete: vi.fn(),
			},
		});

		expect(screen.getByText('another filesystem')).toBeTruthy();
	});

	it('marks a file counted under another name', () => {
		render(DiskTree, {
			props: {
				level: level([
					entry({
						name: 'copy.iso',
						path: '/home/tester/copy.iso',
						kind: 'file',
						hard_linked: true,
						excluded_from_total: true,
						disk_bytes: 0,
						child_count: 0,
					}),
				]),
				complete: true,
				onOpen: vi.fn(),
				onExpand: vi.fn(),
				onRequestDelete: vi.fn(),
			},
		});

		expect(screen.getByText('counted elsewhere')).toBeTruthy();
	});
});

describe('what can be opened', () => {
	it('offers a directory with children as a button, and a file as plain text', () => {
		const onOpen = vi.fn();
		render(DiskTree, {
			props: {
				level: level([
					entry(),
					entry({ name: 'notes.txt', path: '/home/tester/notes.txt', kind: 'file', child_count: 0 }),
				]),
				complete: true,
				onOpen,
				onExpand: vi.fn(),
				onRequestDelete: vi.fn(),
			},
		});

		expect(screen.getByRole('button', { name: 'Downloads' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'notes.txt' })).toBeNull();
	});

	it('navigates through the breadcrumb', async () => {
		const onOpen = vi.fn();
		render(DiskTree, {
			props: {
				level: {
					entry: entry(),
					children: [],
					breadcrumb: [ROOT, entry()],
				},
				complete: true,
				onOpen,
				onExpand: vi.fn(),
				onRequestDelete: vi.fn(),
			},
		});

		await fireEvent.click(screen.getByRole('button', { name: 'tester' }));

		expect(onOpen).toHaveBeenCalledWith('/home/tester');
	});
});

describe('selection', () => {
	it('hands exactly the ticked rows to the parent', async () => {
		const onRequestDelete = vi.fn();
		render(DiskTree, {
			props: {
				level: level([
					entry(),
					entry({ name: 'Videos', path: '/home/tester/Videos', child_count: 0 }),
				]),
				complete: true,
				onOpen: vi.fn(),
				onExpand: vi.fn(),
				onRequestDelete,
			},
		});

		await fireEvent.click(screen.getByLabelText('Select Videos'));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete selected…' }));

		expect(onRequestDelete).toHaveBeenCalledTimes(1);
		const chosen = onRequestDelete.mock.calls[0][0] as { path: string }[];
		expect(chosen.map((item) => item.path)).toEqual(['/home/tester/Videos']);
	});

	it('is cleared when the user moves to another folder', async () => {
		const onRequestDelete = vi.fn();
		const { rerender } = render(DiskTree, {
			props: {
				level: level([entry()]),
				complete: true,
				onOpen: vi.fn(),
				onExpand: vi.fn(),
				onRequestDelete,
			},
		});

		await fireEvent.click(screen.getByLabelText('Select Downloads'));
		// Phase 61D: the selection lives in the shared ActionBar, which says "1 item selected".
		expect(screen.getByText('1 item selected')).toBeTruthy();

		await rerender({
			level: {
				entry: entry(),
				children: [entry({ name: 'iso', path: '/home/tester/Downloads/iso', child_count: 0 })],
				breadcrumb: [ROOT, entry()],
			},
			complete: true,
			onOpen: vi.fn(),
			onExpand: vi.fn(),
			onRequestDelete,
		});

		// Phase 61D: an empty selection has no bar and no verb to press, rather than a disabled one.
		expect(screen.queryByRole('region', { name: 'Selection' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Delete selected…' })).toBeNull();
	});
});
