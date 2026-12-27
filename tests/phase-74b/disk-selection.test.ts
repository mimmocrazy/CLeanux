import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DiskTree from '../../src/lib/DiskTree.svelte';
import { coveredBy, pickAll, togglePick } from '../../src/lib/diskPick';
import type { DiskEntry, DiskLevel, DiskLock } from '../../src/lib/types';

/**
 * Phase 74B — Disk usage offers a box only where deleting works, and a folder ticked with
 * something inside it counts once.
 */

afterEach(cleanup);

const GB = 1024 ** 3;

function entry(path: string, gb: number, locked: DiskLock | null = null, children = 0): DiskEntry {
	return {
		name: path.split('/').pop()!,
		path,
		kind: children > 0 ? 'directory' : 'file',
		disk_bytes: gb * GB,
		apparent_bytes: gb * GB,
		entry_count: children,
		unreadable: false,
		hard_linked: false,
		excluded_from_total: false,
		child_count: children,
		locked
	};
}

function show(path: string, children: DiskEntry[], inside: Record<string, DiskEntry[]> = {}) {
	const here = entry(path, 100, null, children.length);
	const level: DiskLevel = { entry: here, children, breadcrumb: [here] };
	const onRequestDelete = vi.fn();
	render(DiskTree, {
		level,
		complete: true,
		onOpen: vi.fn(),
		onExpand: async (at: string) => inside[at] ?? [],
		onRequestDelete
	});
	return onRequestDelete;
}

const box = (name: string) => screen.queryByRole('checkbox', { name }) as HTMLInputElement | null;

describe('a box only where deleting works', () => {
	it('draws none on a system folder, and no "select all" where nothing can go', () => {
		show('/', [entry('/usr', 20, 'outside_home', 3), entry('/home', 60, 'outside_home', 1)]);
		expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
		expect(screen.getByRole('button', { name: 'usr' })).toBeInTheDocument();
		expect(document.querySelector('.row .pick')).toHaveAttribute('title', expect.stringContaining('Outside your home folder'));
	});

	it('selects all that can go, and reaches the dialog with nothing else', async () => {
		const asked = show('/home/sam', [
			entry('/home/sam/nas', 0, 'other_filesystem'),
			entry('/home/sam/a.iso', 4),
			entry('/home/sam/b.iso', 2)
		]);
		expect(box('Select nas')).toBeNull();
		await fireEvent.click(box('Select all')!);
		expect(box('Deselect all')).toBeChecked();
		await fireEvent.click(screen.getByRole('button', { name: 'Delete selected…' }));
		expect(asked.mock.calls[0][0].map((e: DiskEntry) => e.name)).toEqual(['a.iso', 'b.iso']);
	});
});

describe('a folder ticked with something inside it counts once', () => {
	const folder = entry('/home/sam/work', 10, null, 2);
	const inside = { [folder.path]: [entry('/home/sam/work/big.bin', 7), entry('/home/sam/work/small.bin', 3)] };

	it('ticks the rows inside with it, and lists only the folder', async () => {
		const asked = show('/home/sam', [folder, entry('/home/sam/work-old', 1)], inside);
		await fireEvent.click(screen.getByRole('button', { name: 'Expand work' }));
		await screen.findByText('big.bin');

		await fireEvent.click(box('Select big.bin')!);
		await fireEvent.click(box('Select work')!);
		expect(box('Select big.bin')).toBeChecked();
		expect(box('Select big.bin')).toBeDisabled();
		expect(box('Select small.bin')).toBeChecked();
		expect(box('Select work-old')).not.toBeChecked();

		await fireEvent.click(screen.getByRole('button', { name: 'Delete selected…' }));
		expect(asked.mock.calls[0][0]).toEqual([folder]);

		await fireEvent.click(box('Select work')!);
		expect(box('Select big.bin')).not.toBeChecked();
		expect(box('Select big.bin')).toBeEnabled();
	});

	it('"Select all" names the topmost folders', async () => {
		const asked = show('/home/sam', [folder, entry('/home/sam/work-old', 1)], inside);
		await fireEvent.click(screen.getByRole('button', { name: 'Expand work' }));
		await screen.findByText('big.bin');
		await fireEvent.click(box('Select all')!);
		await fireEvent.click(screen.getByRole('button', { name: 'Delete selected…' }));
		expect(asked.mock.calls[0][0].map((e: DiskEntry) => e.name)).toEqual(['work', 'work-old']);
	});
});

describe('the rules on their own', () => {
	const rows = [entry('/h/a', 3, 'other_filesystem', 2), entry('/h/a/x', 1), entry('/h/a/x/y', 1), entry('/h/ab', 1)];

	it('a locked folder still lets go of what is inside it', () => {
		expect([...pickAll(rows)]).toEqual(['/h/a/x', '/h/ab']);
	});

	it('a name that only starts the same is not inside', () => {
		expect([...coveredBy(rows, new Set(['/h/a']))]).toEqual(['/h/a/x', '/h/a/x/y']);
		expect([...togglePick(new Set(['/h/ab', '/h/a/x']), '/h/a')]).toEqual(['/h/ab', '/h/a']);
	});
});
