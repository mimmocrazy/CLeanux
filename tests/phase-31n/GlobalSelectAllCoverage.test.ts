/**
 * Phase 31N — closing the last gaps in master Select-All coverage.
 *
 * A repo-wide inventory (grep for `type="checkbox"` / `<Checkbox` across `src/lib/`) found
 * three multi-select lists that still lacked the tri-state master control Phase 31M gave
 * `DpkgView`/`DockerCleanupCard` and Phase 31L gave `CleanupView` via `KeyedSelection`:
 * `AptUpdatesCard` (three groups sharing one selection set), `SnapUpdatesCard` (one flat
 * list), and `DiskTree` (a flattened, expandable tree). `FlatpakUpdatesCard`/
 * `FlatpakUnusedList` have no per-row selection at all — nothing to add a master to — and
 * `AutostartView`/`ServicesView` render no checkboxes, so neither needs coverage here.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import AptUpdatesCard from '../../src/lib/AptUpdatesCard.svelte';
import SnapUpdatesCard from '../../src/lib/SnapUpdatesCard.svelte';
import type { DiskEntry, DiskLevel, RefreshSchedule, SnapUpdate, Upgrade } from '../../src/lib/types';

const DiskTree = (await import('../../src/lib/DiskTree.svelte')).default;

// ------------------------------------------------------------------------------ AptUpdatesCard

const READY: Upgrade = {
	name: 'curl',
	architecture: 'amd64',
	from_version: '8.5.0-1',
	to_version: '8.5.0-2',
	origin: 'resolute-security',
	security: true,
	status: 'ready'
};

const READY_2: Upgrade = {
	name: 'wget',
	architecture: 'amd64',
	from_version: '1.21-1',
	to_version: '1.21-2',
	origin: 'resolute-security',
	security: false,
	status: 'ready'
};

const PHASED: Upgrade = {
	name: 'software-properties-common',
	architecture: 'all',
	from_version: '0.99.49',
	to_version: '0.99.50',
	origin: 'resolute-updates',
	security: false,
	status: { phased: { percent: 10 } }
};

function mountApt(upgrades: Upgrade[] | null, overrides: Record<string, unknown> = {}) {
	const props = {
		available: true,
		upgrades,
		loading: false,
		busy: false,
		onRefreshIndex: vi.fn(),
		onRequestUpgradeAll: vi.fn(),
		onRequestUpgradeSelected: vi.fn(),
		...overrides
	};
	render(AptUpdatesCard, props);
	return props;
}

function masterFor(groupHeading: string): HTMLInputElement {
	return screen
		.getByText(groupHeading)
		.closest('header')!
		.querySelector('input[type="checkbox"]') as HTMLInputElement;
}

describe('AptUpdatesCard — per-group master Select All', () => {
	it('gives each group its own master, all unchecked at rest', () => {
		mountApt([READY, READY_2, PHASED]);

		const ready = masterFor('Ready to install');
		const phased = masterFor('Being rolled out gradually');
		expect(ready.checked).toBe(false);
		expect(ready.indeterminate).toBe(false);
		expect(phased.checked).toBe(false);
		expect(phased.indeterminate).toBe(false);
	});

	it('goes indeterminate after one of several rows in a group is ticked, leaving the other group alone', async () => {
		mountApt([READY, READY_2, PHASED]);

		// Checkboxes: [0] ready-master, [1] curl, [2] wget, [3] phased-master, [4] phased row.
		await fireEvent.click(screen.getAllByRole('checkbox')[1]);

		expect(masterFor('Ready to install').indeterminate).toBe(true);
		expect(masterFor('Ready to install').checked).toBe(false);
		expect(masterFor('Being rolled out gradually').indeterminate).toBe(false);
	});

	it('ticking a group master selects every item in that group only', async () => {
		mountApt([READY, READY_2, PHASED]);

		await fireEvent.click(masterFor('Ready to install'));

		const readyBoxes = [screen.getAllByRole('checkbox')[1], screen.getAllByRole('checkbox')[2]] as HTMLInputElement[];
		for (const box of readyBoxes) expect(box.checked).toBe(true);
		expect((screen.getAllByRole('checkbox')[4] as HTMLInputElement).checked).toBe(false);
	});

	it('clicking a fully-selected group master again clears just that group', async () => {
		mountApt([READY, READY_2, PHASED]);

		const master = masterFor('Ready to install');
		await fireEvent.click(master);
		await fireEvent.click(master);

		const readyBoxes = [screen.getAllByRole('checkbox')[1], screen.getAllByRole('checkbox')[2]] as HTMLInputElement[];
		for (const box of readyBoxes) expect(box.checked).toBe(false);
	});

	it('is disabled when its own group is empty', () => {
		// Only a "ready" package: the "Being rolled out gradually" group never renders, so there
		// is no master to be disabled for it — the group header itself does not exist.
		mountApt([READY]);

		expect(screen.queryByText('Being rolled out gradually')).not.toBeInTheDocument();
	});
});

// ----------------------------------------------------------------------------- SnapUpdatesCard

const SNAP: SnapUpdate = {
	name: 'firefox',
	version: '153.0-1',
	revision: '8664',
	size: '270MB',
	publisher: 'mozilla**',
	notes: '-'
};

const SNAP_2: SnapUpdate = {
	name: 'code',
	version: '1.95',
	revision: '512',
	size: '180MB',
	publisher: 'vscode**',
	notes: '-'
};

const SCHEDULE: RefreshSchedule = {
	timer: '00:00~24:00/4',
	last: 'today at 09:39',
	next: 'today at 16:41'
};

function mountSnap(updates: SnapUpdate[] | null, overrides: Record<string, unknown> = {}) {
	const props = {
		available: true,
		updates,
		schedule: SCHEDULE,
		loading: false,
		busy: false,
		onRequestRefresh: vi.fn(),
		...overrides
	};
	render(SnapUpdatesCard, props);
	return props;
}

describe('SnapUpdatesCard — master Select All', () => {
	it('is unchecked and not indeterminate with nothing selected', () => {
		mountSnap([SNAP, SNAP_2]);

		const master = screen.getAllByRole('checkbox')[0] as HTMLInputElement;
		expect(master.checked).toBe(false);
		expect(master.indeterminate).toBe(false);
	});

	it('goes indeterminate after one of several rows is ticked', async () => {
		mountSnap([SNAP, SNAP_2]);

		const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
		await fireEvent.click(boxes[1]);

		expect(boxes[0].indeterminate).toBe(true);
		expect(boxes[0].checked).toBe(false);
	});

	it('ticking the master selects every update', async () => {
		mountSnap([SNAP, SNAP_2]);

		const master = screen.getAllByRole('checkbox')[0];
		await fireEvent.click(master);

		// Phase 61D: the count lives in the ActionBar's summary.
		expect(screen.getByText('2 snaps selected')).toBeInTheDocument();
		for (const box of screen.getAllByRole('checkbox') as HTMLInputElement[]) {
			expect(box.checked).toBe(true);
		}
	});

	it('clicking the master again while everything is selected clears the selection', async () => {
		mountSnap([SNAP, SNAP_2]);

		const master = screen.getAllByRole('checkbox')[0];
		await fireEvent.click(master);
		await fireEvent.click(master);

		// Phase 61D: the ActionBar is absent at zero, and every box is clear again.
		expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument();
		for (const box of screen.getAllByRole('checkbox') as HTMLInputElement[]) {
			expect(box.checked).toBe(false);
		}
	});

	it('is not drawn when there is nothing to refresh', () => {
		// The Phase 64 follow-up: with nothing to tick there is no list, so no master either.
		mountSnap([]);

		expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
	});
});

// ----------------------------------------------------------------------------------- DiskTree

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

// entry_count is set to a value distinct from any selection count below, so the "N items
// inside" figure in the tree header can never collide with the ".chosen" selection count.
const ROOT = entry({ name: 'tester', path: '/home/tester', child_count: 2, entry_count: 99 });
const BIG = entry({ name: 'big', path: '/home/tester/big', disk_bytes: 3_000_000_000 });
const SMALL = entry({
	name: 'notes.txt',
	path: '/home/tester/notes.txt',
	kind: 'file',
	disk_bytes: 1_000_000_000,
	child_count: 0
});
const BIG_CHILDREN = [
	entry({ name: 'videos', path: '/home/tester/big/videos', disk_bytes: 2_700_000_000, child_count: 0 })
];

function mountTree(children: DiskEntry[] = [BIG, SMALL]) {
	const props = {
		level: { entry: ROOT, children, breadcrumb: [ROOT] } as DiskLevel,
		complete: true,
		onOpen: vi.fn(),
		onExpand: vi.fn(async (path: string) => (path === BIG.path ? BIG_CHILDREN : [])),
		onRequestDelete: vi.fn()
	};
	return { ...render(DiskTree, { props }), props };
}

// Phase 31Q made the master checkbox's accessible name track its own state — "Select all" while
// anything is missing from the selection, "Deselect all" once every row already is — so a helper
// that greps for it after ticking everything must match either string, not pin one.
function masterCheckbox(): HTMLInputElement {
	return screen.getByRole('checkbox', { name: /^(Select|Deselect) all$/ }) as HTMLInputElement;
}

describe('DiskTree — master Select All', () => {
	it('is unchecked and not indeterminate with nothing selected', () => {
		mountTree();

		expect(masterCheckbox().checked).toBe(false);
		expect(masterCheckbox().indeterminate).toBe(false);
	});

	it('goes indeterminate after one of several rows is ticked', async () => {
		mountTree();

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select big' }));

		expect(masterCheckbox().indeterminate).toBe(true);
		expect(masterCheckbox().checked).toBe(false);
	});

	it('ticking the master selects every currently-visible row', async () => {
		mountTree();

		await fireEvent.click(masterCheckbox());

		expect(screen.getByText(/2 items/)).toBeInTheDocument();
		expect((screen.getByRole('checkbox', { name: 'Select big' }) as HTMLInputElement).checked).toBe(
			true
		);
		expect(
			(screen.getByRole('checkbox', { name: 'Select notes.txt' }) as HTMLInputElement).checked
		).toBe(true);
	});

	it('clicking the master again while everything is selected clears the selection', async () => {
		mountTree();

		await fireEvent.click(masterCheckbox());
		await fireEvent.click(masterCheckbox());

		// Phase 61D: an empty selection is the absent ActionBar, not a "Nothing selected" line.
		expect(screen.queryByRole('region', { name: 'Selection' })).toBeNull();
	});

	it('reflects only the rows currently on screen, not a collapsed branch’s hidden descendants', async () => {
		mountTree();

		await fireEvent.click(screen.getByRole('button', { name: 'Expand big' }));
		await screen.findByText('videos');

		// Three rows now visible: big, videos, notes.txt.
		// Since Phase 74B "videos" is ticked with the folder it is in, not counted beside it.
		await fireEvent.click(masterCheckbox());
		expect(screen.getByText(/2 items/)).toBeInTheDocument();
		expect(screen.getByRole('checkbox', { name: 'Select videos' })).toBeChecked();

		// Collapsing "big" takes "videos" out of the rows the master tracks — the same rule that already governs a single row's tick (Phase 21C).
		await fireEvent.click(screen.getByRole('button', { name: 'Collapse big' }));
		expect(screen.getByText(/2 items/)).toBeInTheDocument();
		expect(masterCheckbox().checked).toBe(true);
	});

	it('is disabled when the level has no entries', () => {
		mountTree([]);

		expect(screen.queryByRole('checkbox', { name: 'Select all' })).not.toBeInTheDocument();
	});
});
