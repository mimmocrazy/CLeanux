/**
 * Phase 21B — one alignment rule across the four data tables.
 *
 * 19D gave three of them the right *mechanism*: a `.headers` legend and its rows on one shared
 * `grid-template-columns`, so a column cannot drift out of alignment with its name. What that
 * left was the inside of the cells — `tabular-nums`, the data face and right-alignment applied
 * to some numeric columns and not others — and one table that never got the mechanism at all:
 * the Docker list had eight columns of container data and no column names whatsoever.
 *
 * The rule these tests hold the four to:
 *
 * > A numeric column is right-aligned, set in fixed-width figures, and its header sits over
 * > the last digit rather than the first. The header and the body come from one column
 * > definition, never two that happen to match.
 *
 * Mostly source-level assertions, for the reason 19A and 19D already established: jsdom has no
 * layout engine, so `font-variant-numeric`, `text-align` and a grid track list are read from
 * the stylesheet rather than from a computed box that does not exist. The rendered assertions
 * here are the ones about *structure* — how many cells a row actually has — which is exactly
 * what a source-level test cannot see.
 */
import { render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import DiskTree from '../../src/lib/DiskTree.svelte';
import ProcessList from '../../src/lib/ProcessList.svelte';
import SocketList from '../../src/lib/SocketList.svelte';
import StackList from '../../src/lib/StackList.svelte';
import type {
	AppGroup,
	Container,
	DiskEntry,
	DiskLevel,
	ProcessListing,
	Socket,
	SortColumn
} from '../../src/lib/types';

const LIB = join(process.cwd(), 'src/lib');

function source(name: string): string {
	return readFileSync(join(LIB, name), 'utf8');
}

/** Just the stylesheet, so prose in a doc comment is never mistaken for a declaration. */
function styles(name: string): string {
	return source(name).match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
}

/** The declaration block for one selector, matched exactly at the start of a line. */
function rule(name: string, selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return styles(name).match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

/** The stylesheet with its comments removed, for counting declarations rather than mentions. */
function declarations(name: string): string {
	return styles(name).replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * The grid cells of a row, with `display: contents` wrappers unwrapped.
 *
 * `ProcessList` puts its row inside a `.disclosure` button so the whole row is one click
 * target; `display: contents` removes that button's own box, and its children — not the button
 * — are the grid items. Counting DOM children naively would report one cell where there are
 * seven, which is not a fact about the layout, only about the markup.
 */
function cells(row: Element | null): Element[] {
	if (!row) return [];
	return [...row.children].flatMap((child) =>
		child.classList.contains('disclosure') ? [...child.children] : [child]
	);
}

// ------------------------------------------------------------------------------- fixtures

const LISTENING: Socket = {
	protocol: 'tcp',
	local: '127.0.0.1:8080',
	remote: null,
	state: 'listen',
	uid: 1000,
	user: 'tester',
	inode: 53180,
	holders: [{ pid: 2000, comm: 'python3', start_time: 4500, exe: null, cmdline: [] }],
	registered_service: null,
	dev_service: null
};

function socketProps(overrides: Record<string, unknown> = {}) {
	return {
		sockets: [LISTENING],
		currentUid: 1000,
		showConnections: false,
		onRequestFree: vi.fn(),
		...overrides
	};
}

function group(overrides: Partial<AppGroup> = {}): AppGroup {
	return {
		key: 'desktop:com.anthropic.Claude',
		name: 'Claude',
		icon: 'claude-desktop',
		icon_data_uri: null,
		origin: { kind: 'deb' },
		signal: 'cgroup_app',
		processes: [
			{
				pid: 100,
				ppid: 1,
				label: 'main',
				uid: 1000,
				start_time: 1100,
				memory_kilobytes: 100_000,
				memory_exact: true,
				exe: '/usr/bin/thing',
				cpu_percent: 1.5,
				threads: 12
			}
		],
		memory_kilobytes: 300_000,
		memory_exact: true,
		is_system: false,
		cpu_percent: 4.5,
		started_ticks: 60_000,
		threads: 36,
		...overrides
	};
}

function processProps(overrides: Record<string, unknown> = {}) {
	const listing: ProcessListing = {
		groups: [group()],
		current_uid: 1000,
		has_inexact_memory: false,
		has_cpu_baseline: true,
		boot_time_epoch: 1_784_711_569,
		ticks_per_second: 100,
		system: null
	};

	return {
		listing,
		search: '',
		sortColumn: 'memory' as SortColumn,
		sortDescending: true,
		showSystem: false,
		systemOverrides: {} as Record<string, boolean>,
		onSort: vi.fn(),
		onShowSystemChange: vi.fn(),
		onToggleSystemOverride: vi.fn(),
		onTerminate: vi.fn(),
		onDialogOpenChange: vi.fn(),
		...overrides
	};
}

const CONTAINER: Container = {
	id: 'aaaaaaaaaaaabbbb',
	name: 'shop-web-1',
	image: 'nginx:alpine',
	state: 'running',
	status: 'Up 2 hours',
	ports: [],
	project: 'shop',
	service: 'web',
	created_epoch: 1_700_000_000
};

function stackProps(overrides: Record<string, unknown> = {}) {
	return {
		stacks: [{ project: 'shop', containers: [CONTAINER] }],
		samples: {},
		busy: null,
		onStart: vi.fn(),
		onStop: vi.fn(),
		onRestart: vi.fn(),
		onLogs: vi.fn(),
		onEnv: vi.fn(),
		onDelete: vi.fn(),
		onStackAction: vi.fn(),
		...overrides
	};
}

function diskEntry(overrides: Partial<DiskEntry> = {}): DiskEntry {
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

function diskProps(children: DiskEntry[] = [diskEntry()]) {
	const root = diskEntry({ name: 'tester', path: '/home/tester', child_count: 4 });
	const level: DiskLevel = { entry: root, children, breadcrumb: [root] };
	return {
		level,
		complete: true,
		onOpen: vi.fn(),
		onExpand: vi.fn(),
		onRequestDelete: vi.fn()
	};
}

// ------------------------------------------------------- one column definition, two consumers

describe('a header and its values come from one column definition', () => {
	/*
	 * The expected counts are the deliberate exceptions, not slack in the rule. SocketList's
	 * second is the narrow-window variant, which drops the owner column from both at once. ProcessList's second is the expanded process list, which is the same
	 * grid minus the two leading columns its indent stands in for. DiskTree's second (Phase 64) is
	 * not a row at all: it sets the picture beside the list when there is room for both.
	 */
	it.each([
		['SocketList.svelte', '.headers,\n\t.row', 2],
		['DiskTree.svelte', '.header-cols,\n\t.row', 2]
	])('%s declares its tracks for the legend and the rows together', (name, selector, count) => {
		expect(rule(name, selector)).toContain('grid-template-columns');
		expect(declarations(name).match(/grid-template-columns/g)).toHaveLength(count);
	});

	// Phase 61C: Running is a real `<table>`, where a header and its values share one column by
	// construction — there is no track list to restate, so the rule is satisfied structurally.
	it('ProcessList.svelte declares no grid tracks at all: its columns are the table\'s own', () => {
		expect(declarations('ProcessList.svelte')).not.toMatch(/grid-template-columns/);
		const { container } = render(ProcessList, processProps());
		expect(container.querySelector('table > thead')).not.toBeNull();
	});

	/*
	 * The Docker table is the one case where the legend and the rows live in different
	 * components, so the definition cannot sit in either of them — it is a token in `app.css`,
	 * and both read it. Restating the track list in one of the two would put the tables back
	 * where 19D found them: aligned by coincidence.
	 */
	it('keeps the Docker column contract in one place both components can read', () => {
		const css = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');

		expect(css).toContain('--container-row-columns:');
		expect(rule('StackList.svelte', '.headers')).toContain(
			'grid-template-columns: var(--container-row-columns)'
		);
		expect(rule('ContainerRow.svelte', '.row')).toContain(
			'grid-template-columns: var(--container-row-columns)'
		);
	});

	it('leaves neither Docker component restating the tracks', () => {
		for (const name of ['StackList.svelte', 'ContainerRow.svelte']) {
			expect(declarations(name)).not.toMatch(/grid-template-columns:\s*minmax/);
		}
	});
});

// ------------------------------------------------------------------ the same number of cells

describe('every table reports the same column count in its header and its rows', () => {
	// Five since Phase 64 (Port, Program, Reachable from, Owner, actions), whatever kind of row.
	it('SocketList', () => {
		const { container } = render(SocketList, socketProps());

		expect(cells(container.querySelector('.headers'))).toHaveLength(5);
		expect(cells(container.querySelector('.row'))).toHaveLength(5);
	});

	it('SocketList, a program and the connections inside it', () => {
		const { container } = render(
			SocketList,
			socketProps({ sockets: [{ ...LISTENING, state: 'established', remote: '1.1.1.1:443' }], search: 'tcp' })
		);

		expect(cells(container.querySelector('.headers'))).toHaveLength(5);
		expect(cells(container.querySelector('.row.summary'))).toHaveLength(5);
		expect(cells(container.querySelector('.row.nested'))).toHaveLength(5);
	});

	it('ProcessList', () => {
		// Six since Phase 61C (Name, CPU, Memory, Disk I/O, Processes, actions). The number is not
		// the rule — the rule is that the header and every kind of row agree — but pinning it is
		// what catches a cell added to a row and forgotten in the header.
		const { container } = render(ProcessList, processProps());

		expect(container.querySelectorAll('thead th')).toHaveLength(6);
		expect(container.querySelectorAll('tr.group:first-child > td')).toHaveLength(6);
	});

	it('DiskTree', () => {
		// Phase 59 split `.headers` into two stacked bands — `.header-cols` (the column labels)
		// and `.selection-bar` (select-all's partner, "Delete selected") — so the column-count
		// check now targets `.header-cols`, the one that actually shares the row's grid.
		const { container } = render(DiskTree, { props: diskProps() });

		expect(cells(container.querySelector('.header-cols'))).toHaveLength(4);
		expect(cells(container.querySelector('.row'))).toHaveLength(4);
	});

	/*
	 * The Docker table had no header row at all until this phase — eight columns of data with
	 * nothing saying which was which, so a figure had to be identified by guessing what it
	 * looked like. (Phase 24H later dropped the two sparkline columns this comment used to
	 * describe — every remaining track now has a name, so there is no unlabelled cell left to
	 * account for. Phase 59 prepended a ninth, the per-row selection checkbox — its header cell
	 * carries a visually-hidden "Select" label rather than nothing, so the no-blank-cell rule
	 * below still holds. Phase 64 folded Age into State, "exited 2 days ago": seven.)
	 */
	it('the Docker table, which had no column names before this phase', () => {
		const { container } = render(StackList, stackProps());

		const headers = cells(container.querySelector('.headers'));
		const row = cells(container.querySelector('[data-testid="container-row"]'));

		expect(headers).toHaveLength(7);
		expect(row).toHaveLength(7);
		expect(headers.filter((cell) => cell.textContent?.trim() === '')).toHaveLength(0);
	});

	it('names the Docker columns rather than leaving the figures to be guessed at', () => {
		const { getByText } = render(StackList, stackProps());

		for (const name of ['Container', 'State', 'Ports', 'CPU', 'Memory']) {
			expect(getByText(name)).toBeTruthy();
		}
	});
});

// ----------------------------------------------------------------- numeric columns, one rule

describe('a numeric column is right-aligned and set in fixed-width figures', () => {
	it.each([['ContainerRow.svelte', '.cpu,\n\t.memory']])('%s (%s)', (name, selector) => {
		const declarations = rule(name, selector);

		expect(declarations).toContain('text-align: right');
		expect(declarations).toContain('font-variant-numeric: tabular-nums');
		// Phase 61D: the UI face's tabular numerals, as Running's since 61C — mono is for paths,
		// versions, pids and unit ids.
		expect(declarations).not.toContain('font-family: var(--font-data)');
	});

	// Phase 61D: Disk sizes are the UI face's tabular numerals, as Running's are since 61C.
	it('DiskTree.svelte right-aligns its sizes in fixed-width figures', () => {
		const declarations = rule('DiskTree.svelte', '.size');
		expect(declarations).toContain('text-align: right');
		expect(declarations).toContain('font-variant-numeric: tabular-nums');
	});

	// Phase 61C: Running's figures are the UI face's tabular numerals, not mono — the Spec Sheet
	// keeps mono for pids, paths and versions. Still right-aligned, still fixed-width digits.
	it('ProcessList.svelte right-aligns every numeric cell and sets its figures tabular', () => {
		expect(rule('ProcessList.svelte', '.num')).toContain('text-align: right');
		expect(rule('ProcessList.svelte', '.figure')).toContain('font-variant-numeric: tabular-nums');
	});

	it('puts the header over the last digit, not the first', () => {
		// ProcessList's numeric headers are `th.num`, the same right-aligned class as their cells.
		const { container } = render(ProcessList, processProps());
		const cpu = [...container.querySelectorAll('thead th')].find((th) => th.textContent?.includes('CPU'));
		expect(cpu?.classList.contains('num')).toBe(true);

		expect(rule('DiskTree.svelte', '.header.numeric')).toContain('text-align: right');
		expect(rule('StackList.svelte', '.header.numeric,\n\t.header.actions')).toContain(
			'text-align: right'
		);
	});

	/*
	 * Not every column of digits is a quantity. An address and a pid are read as identifiers —
	 * compared for equality, scanned for an odd one out — so they get fixed-width figures and
	 * the data face without being pushed to the right, where they would look like something
	 * that could be summed.
	 */
	/* Phase 23D: the address became two lines; the data face lives on the first (`.line1`),
	   since the registration caveat on the second is prose, not a figure. */
	it.each(['.address .line1', '.pid'])(
		'SocketList sets %s in the data face, left-aligned',
		(selector) => {
		const declarations = rule('SocketList.svelte', selector);

		expect(declarations).toContain('font-family: var(--font-data)');
		expect(declarations).toContain('font-variant-numeric: tabular-nums');
		expect(declarations).not.toContain('text-align: right');
	});

	it('sets a pid the same way in both tables that show one', () => {
		const socket = rule('SocketList.svelte', '.pid');
		const process = rule('ProcessList.svelte', '.pid');

		for (const declaration of ['font-family: var(--font-data)', 'font-variant-numeric']) {
			expect(socket).toContain(declaration);
			expect(process).toContain(declaration);
		}
	});

	it('lines up a column of uids', () => {
		expect(rule('SocketList.svelte', '.owner')).toContain('font-variant-numeric: tabular-nums');
	});
});

// --------------------------------------------------------------------- the badge inside a row

describe('a badge sits inside a row instead of setting its height', () => {
	/*
	 * At line-height 1.5 the badge box came out taller than the 0.82rem text beside it. In
	 * SocketList every row carries one, so the cost was invisible; in DiskTree only the rows
	 * with a caveat do, and those rows stood proud of the rest — a ragged rhythm that encoded
	 * nothing.
	 */
	it('is set tighter than the text it sits beside', () => {
		const badge = rule('Badge.svelte', '.badge');

		expect(badge).toContain('line-height: 1.3');
		expect(badge).toContain('font-size: 0.72rem');
		expect(badge).toContain('padding: 0.05rem var(--space-2)');
	});

	it('still shrinks to its label rather than stretching a cell', () => {
		expect(rule('Badge.svelte', '.badge')).toContain('flex-shrink: 0');
	});

	it('renders at the same height whether or not a row has one', () => {
		// Structural rather than measured: jsdom has no layout. What is checkable here is that a
		// row without a caveat has the same cell count as one with it, so the badge is inside a
		// cell and never a column of its own.
		const { container } = render(
			DiskTree,
			{
				props: diskProps([
					diskEntry(),
					diskEntry({ name: 'locked', path: '/home/tester/locked', unreadable: true })
				])
			}
		);

		const rows = [...container.querySelectorAll('.row')];
		expect(rows).toHaveLength(2);
		expect(cells(rows[0])).toHaveLength(cells(rows[1]).length);
		expect(rows[1].textContent).toContain('unreadable');
	});
});

// ------------------------------------------------------------------------------ no regression

describe('the audit changed the cells and not the tables', () => {
	// Phase 61D: Ports rows are ruled rows at the tall row height, padded only vertically.
	it('SocketList.svelte sizes its rows from the tall row token', () => {
		expect(styles('SocketList.svelte')).toMatch(/\n\t\.row \{[^}]*min-height: var\(--row-height-tall\)/);
	});

	// Phase 61D: Docker rows are ruled rows at the tall row height. Phase 61D.2: padded to the
	// card's content edge.
	it('ContainerRow.svelte sizes its rows from the tall row token', () => {
		// Phase 64: no card around the list, so a row pads by the bleed it reaches out by.
		expect(rule('ContainerRow.svelte', '.row')).toContain('min-height: var(--row-height-tall)');
		expect(rule('ContainerRow.svelte', '.row')).toContain('padding: var(--space-2) var(--bleed)');
	});

	// Phase 61D: Disk rows are ruled rows on the page — a token height, padded only vertically.
	it('DiskTree.svelte sizes its rows from the row token', () => {
		expect(styles('DiskTree.svelte')).toMatch(/\n\t\.row \{[^}]*min-height: var\(--row-height\)/);
	});

	// Phase 61C: Running's cells pad horizontally from the scale; the row height is a token.
	it('ProcessList.svelte still pads its rows from the spacing scale', () => {
		expect(rule('ProcessList.svelte', 'td')).toContain('padding: 0 var(--space-3)');
	});

	it('gives the new Docker legend the same treatment as the other two', () => {
		const header = rule('StackList.svelte', '.header');

		expect(header).toContain('--color-ink-faint');
		// Phase 61D: sentence case at the caption size, not 11px caps.
		expect(header).toContain('font-size: var(--text-xs)');
		expect(header).toContain('letter-spacing: var(--tracking-xs)');
		expect(header).not.toContain('text-transform: uppercase');
	});

	it('pins the Docker legend, now that a page holds one', () => {
		// Phase 64: one legend for every stack. It was unpinned while each stack drew its own.
		expect(rule('StackList.svelte', '.headers')).toContain('position: sticky');
		expect(rule('SocketList.svelte', '.headers')).toContain('position: sticky');
	});
});
