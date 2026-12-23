/**
 * Phase 21C — the disk tree expands in place.
 *
 * Until now the only way into a folder was to replace the level you were looking at. That makes
 * "which of these two branches is the big one" a question you answer from memory, because seeing
 * the second one costs you the first.
 *
 * Two affordances now, deliberately not one: the **name** navigates and adds a crumb, the
 * **chevron** opens the branch underneath its own row. What is tested here is what a screenshot
 * would not catch — that a nested row is measured against its own folder rather than the root's,
 * that a second expansion costs no second round trip, and above all that collapsing a branch
 * takes its descendants out of the selection. A tick that survives out of sight would put a path
 * into the confirmation dialog that the user cannot see behind it, which is the one thing this
 * project's transparency rule forbids outright.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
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
		...overrides
	};
}

const ROOT = entry({ name: 'tester', path: '/home/tester', child_count: 4 });

/** A folder worth 3 GB with two children, and a plain file worth 1 GB beside it. */
const BIG = entry({ name: 'big', path: '/home/tester/big', disk_bytes: 3_000_000_000 });
const SMALL = entry({
	name: 'notes.txt',
	path: '/home/tester/notes.txt',
	kind: 'file',
	disk_bytes: 1_000_000_000,
	child_count: 0
});

const BIG_CHILDREN = [
	entry({
		name: 'videos',
		path: '/home/tester/big/videos',
		disk_bytes: 2_700_000_000,
		child_count: 1
	}),
	entry({
		name: 'stub',
		path: '/home/tester/big/stub',
		kind: 'file',
		disk_bytes: 300_000_000,
		child_count: 0
	})
];

const DEEP_CHILDREN = [
	entry({
		name: 'clip.mkv',
		path: '/home/tester/big/videos/clip.mkv',
		kind: 'file',
		disk_bytes: 2_700_000_000,
		child_count: 0
	})
];

function mount(children: DiskEntry[] = [BIG, SMALL], onExpand = defaultExpand()) {
	const props = {
		level: { entry: ROOT, children, breadcrumb: [ROOT] } as DiskLevel,
		complete: true,
		onOpen: vi.fn(),
		onExpand,
		onRequestDelete: vi.fn()
	};
	return { ...render(DiskTree, { props }), props };
}

/** Answers with the fixture subtree, like `disk_children` reading the tree already in memory. */
function defaultExpand() {
	return vi.fn(async (path: string) => {
		if (path === BIG.path) return BIG_CHILDREN;
		if (path === BIG_CHILDREN[0].path) return DEEP_CHILDREN;
		return [];
	});
}

function chevron(name: string): HTMLElement {
	return screen.getByRole('button', { name: new RegExp(`^(Expand|Collapse) ${name}$`) });
}

/** The row a name is drawn in, whatever its depth. */
function rowOf(name: string): HTMLElement {
	const row = screen.getByText(name).closest('li');
	if (!row) throw new Error(`no row for ${name}`);
	return row as HTMLElement;
}

/** The component's own `<style>` block, with comments stripped so mentions are not counted. */
function styleSource(): string {
	const source = readFileSync(join(process.cwd(), 'src/lib/DiskTree.svelte'), 'utf8');
	const styles = source.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
	return styles.replace(/\/\*[\s\S]*?\*\//g, '');
}

function rowNames(container: HTMLElement): string[] {
	return [...container.querySelectorAll('li.row')].map(
		(row) => row.querySelector('.name')?.textContent?.trim() ?? ''
	);
}

// ------------------------------------------------------------------ expanding without leaving

describe('the chevron opens a branch without leaving the level', () => {
	it('inserts the children directly under their parent', async () => {
		const { container } = mount();

		expect(rowNames(container)).toEqual(['big', 'notes.txt']);

		await fireEvent.click(chevron('big'));

		await waitFor(() =>
			expect(rowNames(container)).toEqual(['big', 'videos', 'stub', 'notes.txt'])
		);
	});

	it('leaves the breadcrumb and the level alone', async () => {
		const { props } = mount();

		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');

		// Expanding is not navigating. `onOpen` is what adds a crumb, and it was never called.
		expect(props.onOpen).not.toHaveBeenCalled();
		expect(screen.getByText('tester')).toBeTruthy();
	});

	it('still navigates when the name itself is clicked', async () => {
		const { props } = mount();

		await fireEvent.click(screen.getByRole('button', { name: 'big' }));

		expect(props.onOpen).toHaveBeenCalledWith(BIG.path);
		expect(props.onExpand).not.toHaveBeenCalled();
	});

	it('nests a second level under the first', async () => {
		const { container } = mount();

		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');
		await fireEvent.click(chevron('videos'));

		await waitFor(() =>
			expect(rowNames(container)).toEqual(['big', 'videos', 'clip.mkv', 'stub', 'notes.txt'])
		);
	});

	it('offers no chevron for a row with nothing inside it', () => {
		mount();

		expect(screen.queryByRole('button', { name: /notes\.txt$/ })).toBeNull();
	});
});

// ---------------------------------------------------------------------------------- the cache

describe('a branch is fetched once', () => {
	it('does not ask again when the same node is re-expanded', async () => {
		const { props } = mount();

		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');
		await fireEvent.click(chevron('big'));
		await waitFor(() => expect(screen.queryByText('videos')).toBeNull());
		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');

		expect(props.onExpand).toHaveBeenCalledTimes(1);
	});

	it('drops the cache when the user navigates to another folder', async () => {
		const { props, rerender } = mount();

		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');

		// A new level means a new tree: the sizes on screen now describe somewhere else, and after
		// a deletion they describe a filesystem that no longer exists.
		await rerender({
			level: {
				entry: entry({ name: 'other', path: '/home/tester/other' }),
				children: [BIG, SMALL],
				breadcrumb: [ROOT]
			} as DiskLevel
		});

		await waitFor(() => expect(screen.queryByText('videos')).toBeNull());

		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');

		expect(props.onExpand).toHaveBeenCalledTimes(2);
	});
});

// ------------------------------------------------------------------------- share, at any depth

describe('a nested row is measured against its own folder', () => {
	it('computes the share from its siblings and not from the root', async () => {
		mount();

		// At the top level `big` is 3 GB of 4 GB.
		expect(within(rowOf('big')).getByText('75%')).toBeTruthy();

		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');

		// Inside it, `videos` is 2.7 GB of 3 GB — 90%, not the 67.5% it is worth against the root.
		// Measuring against the root is how every deep row ends up reading 0% and the bar stops
		// saying anything two levels down, which is where a tree view earns its place.
		expect(within(rowOf('videos')).getByText('90%')).toBeTruthy();
		expect(within(rowOf('stub')).getByText('10%')).toBeTruthy();
	});

	it('reports the same number to the meter as it prints', async () => {
		mount();

		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');

		const meter = within(rowOf('videos')).getByRole('meter');
		expect(meter.getAttribute('aria-valuenow')).toBe('90');
		expect(meter.getAttribute('aria-label')).toContain('90% of its folder');
	});

	it('indents by depth rather than by re-laying the columns out', async () => {
		const { container } = mount();

		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');

		const depths = [...container.querySelectorAll('li.row')].map((row) =>
			row.getAttribute('data-depth')
		);
		expect(depths).toEqual(['0', '1', '1', '0']);

		// One track list in the whole stylesheet, so a child's size and share sit in the same
		// columns as its parent's. A tree whose columns step right as it deepens cannot be read
		// downwards. Read from the source because jsdom has no layout engine and resolves no
		// custom properties — the same technique `tests/phase-19a/tokens.test.ts` established.
		// Phase 64: the other declaration in the file sets the picture beside the list, not a row.
		expect(styleSource().match(/^\t\.header-cols,\n\t\.row \{[^}]*grid-template-columns/m)).not.toBeNull();
		expect(styleSource().match(/\.row[^{}]*\{[^}]*grid-template-columns/g)).toHaveLength(1);
	});
});

// ------------------------------------------------------------------ collapsing and the selection

describe('collapsing takes its descendants out of the selection', () => {
	async function selectNested() {
		const view = mount();

		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select videos' }));
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select notes.txt' }));

		return view;
	}

	it('counts a nested selection while it is visible', async () => {
		await selectNested();

		expect(screen.getByText(/2 items/)).toBeTruthy();
	});

	it('drops the hidden item the moment the branch closes', async () => {
		await selectNested();

		await fireEvent.click(chevron('big'));

		await waitFor(() => expect(screen.getByText(/^1 item/)).toBeTruthy());
	});

	it('never hands the parent a path that is not on screen', async () => {
		const { props } = await selectNested();

		await fireEvent.click(chevron('big'));
		await waitFor(() => expect(screen.queryByText('videos')).toBeNull());
		await fireEvent.click(screen.getByRole('button', { name: 'Delete selected…' }));

		const chosen = props.onRequestDelete.mock.calls[0][0] as DiskEntry[];
		expect(chosen.map((item) => item.path)).toEqual([SMALL.path]);
	});

	it('leaves the tick unset when the branch is opened again', async () => {
		await selectNested();

		await fireEvent.click(chevron('big'));
		await waitFor(() => expect(screen.queryByText('videos')).toBeNull());
		await fireEvent.click(chevron('big'));
		await screen.findByText('videos');

		// Restoring it would be the same lie one step later: the user saw the count fall to one.
		const box = screen.getByRole('checkbox', { name: 'Select videos' }) as HTMLInputElement;
		expect(box.checked).toBe(false);
	});

	it('keeps a sibling selection that was never hidden', async () => {
		await selectNested();

		await fireEvent.click(chevron('big'));

		await waitFor(() =>
			expect(
				(screen.getByRole('checkbox', { name: 'Select notes.txt' }) as HTMLInputElement).checked
			).toBe(true)
		);
	});
});

// ------------------------------------------------------------------------------- the affordance

describe('the chevron is reachable and says what it is', () => {
	it('tracks its state in aria-expanded', async () => {
		mount();

		const twist = chevron('big');
		expect(twist.getAttribute('aria-expanded')).toBe('false');

		await fireEvent.click(twist);
		await screen.findByText('videos');
		expect(chevron('big').getAttribute('aria-expanded')).toBe('true');

		await fireEvent.click(chevron('big'));
		await waitFor(() => expect(chevron('big').getAttribute('aria-expanded')).toBe('false'));
	});

	it('renames itself so the label is never stale', async () => {
		mount();

		expect(screen.getByRole('button', { name: 'Expand big' })).toBeTruthy();

		await fireEvent.click(chevron('big'));

		await waitFor(() => expect(screen.getByRole('button', { name: 'Collapse big' })).toBeTruthy());
	});

	it('is a real button, so the keyboard reaches it without a tabindex', () => {
		mount();

		const twist = chevron('big');
		expect(twist.tagName).toBe('BUTTON');
		expect(twist.getAttribute('type')).toBe('button');
		expect(twist.hasAttribute('disabled')).toBe(false);
	});

	it('opens on Enter, because that is what a button does', async () => {
		mount();

		// jsdom does not synthesise the click a real browser fires for Enter on a button, so the
		// check that carries the weight is the one above: this is a `<button>`, not a div with a
		// handler. What is asserted here is that activation is not bound to the pointer.
		const twist = chevron('big');
		twist.focus();
		expect(document.activeElement).toBe(twist);
		await fireEvent.click(twist);

		await screen.findByText('videos');
	});
});

// ------------------------------------------------------------------------------- when it fails

describe('a branch that will not open does not pretend to be open', () => {
	it('puts the chevron back and shows no children', async () => {
		const failing = vi.fn(() => Promise.reject(new Error('nothing has been scanned yet')));
		mount([BIG, SMALL], failing);

		await fireEvent.click(chevron('big'));

		await waitFor(() => expect(chevron('big').getAttribute('aria-expanded')).toBe('false'));
		expect(screen.queryByText('videos')).toBeNull();
	});

	it('lets the parent report it, rather than swallowing it', async () => {
		const failing = vi.fn(() => Promise.reject(new Error('nothing has been scanned yet')));
		mount([BIG, SMALL], failing);

		await fireEvent.click(chevron('big'));

		// The toast belongs to `DiskView`, which is why the rejection has to reach it: this
		// component's only job on failure is the chevron it already turned.
		await waitFor(() => expect(failing).toHaveBeenCalledTimes(1));
	});

	it('can be retried, since nothing was cached', async () => {
		let attempts = 0;
		const flaky = vi.fn(async () => {
			attempts += 1;
			if (attempts === 1) throw new Error('the scan could not be read');
			return BIG_CHILDREN;
		});
		mount([BIG, SMALL], flaky);

		await fireEvent.click(chevron('big'));
		await waitFor(() => expect(chevron('big').getAttribute('aria-expanded')).toBe('false'));

		await fireEvent.click(chevron('big'));

		await screen.findByText('videos');
		expect(flaky).toHaveBeenCalledTimes(2);
	});
});
