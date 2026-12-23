/**
 * Phase 19D — the three data lists become tables.
 *
 * These lists already shared the right *mechanism*: a `.headers` legend and rows on one
 * `grid-template-columns` contract, so a column cannot drift out of alignment. What they did
 * not share was density. Every row was its own bordered, shadowed card in a stack with a
 * gap — twenty sockets meant twenty competing edges and roughly half the rows per screen a
 * table gives you.
 *
 * Two kinds of assertion, as in 19A. Rendered ones prove the structure is one surface with
 * rows in it. Source-level ones prove the properties a rendered test in jsdom cannot see:
 * jsdom has no layout engine, so `position: sticky` and `font-variant-numeric` are read from
 * the stylesheet rather than from a computed box that does not exist.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import ContainerRow from '../../src/lib/ContainerRow.svelte';
import ProcessList from '../../src/lib/ProcessList.svelte';
import SocketList from '../../src/lib/SocketList.svelte';
import StackList from '../../src/lib/StackList.svelte';
import type {
	AppGroup,
	Container,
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

/** Every declaration block for one selector, joined — for a selector with a shared and an own rule. */
function rules(name: string, selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return [...styles(name).matchAll(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'gm'))]
		.map((m) => m[1])
		.join('\n');
}

// ---------------------------------------------------------------------------- SocketList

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

const ROOT_SOCKET: Socket = {
	protocol: 'tcp',
	local: '0.0.0.0:631',
	remote: null,
	state: 'listen',
	uid: 0,
	user: 'root',
	inode: 161059,
	holders: [],
	registered_service: null,
	dev_service: null
};

function sockets(overrides: Record<string, unknown> = {}) {
	return {
		sockets: [LISTENING, ROOT_SOCKET],
		currentUid: 1000,
		showConnections: false,
		onRequestFree: vi.fn(),
		...overrides
	};
}

// Phase 61D rebuilt Ports in the Running grammar: ruled rows on the page under one sticky
// legend, no bordered surface, and no state badges — protocol and state read as one muted line
// under the address. The truths are unchanged: one list, no card per row, a state is never
// graded, and listening and connected sockets are told apart at a glance.
describe('SocketList is one table, not a stack of cards', () => {
	it('puts the legend and every row inside a single list', () => {
		const { container } = render(SocketList, sockets());
		expect(container.querySelectorAll('.sockets-table')).toHaveLength(1);
		expect(container.querySelectorAll('.row')).toHaveLength(2);
		expect(container.querySelector('.sockets-table .headers')).not.toBeNull();
		expect(container.querySelector('.sockets-table .sockets .row')).not.toBeNull();
	});

	it('gives no row a surface of its own', () => {
		const { container } = render(SocketList, sockets());
		for (const row of container.querySelectorAll('.row')) {
			expect(row.classList.contains('surface')).toBe(false);
		}
	});

	it('keeps the empty message inside the list rather than under it', () => {
		const { container } = render(SocketList, sockets({ sockets: [] }));
		expect(container.querySelector('.sockets-table > .empty')).not.toBeNull();
	});

	// Phase 64: `listen` is what the whole section means, so the line says the protocol alone.
	it('says the protocol as one quiet line under the port', () => {
		const { container } = render(SocketList, sockets());
		const kinds = [...container.querySelectorAll('.port .meta .kind')].map((k) => k.textContent?.trim());
		expect(kinds).toEqual(['TCP', 'TCP']);
		expect(container.querySelector('.address .badge')).toBeNull();
	});

	/* A socket state is a measurement, not a verdict: `listen` is not safer than `estab`. */
	it('never grades a socket state with the classification palette', () => {
		const { container } = render(SocketList, sockets());
		for (const row of container.querySelectorAll('.row')) {
			for (const verdict of ['safe', 'check-first', 'danger']) {
				expect(row.querySelector(`.${verdict}`)).toBeNull();
			}
		}
	});

	it('tells a listening socket from a connected one at a glance', () => {
		const connected: Socket = {
			...LISTENING,
			state: 'established',
			remote: '93.184.216.34:443',
			inode: 53181
		};
		const { container } = render(
			SocketList,
			sockets({ sockets: [LISTENING, connected], search: 'tcp' })
		);
		// Phase 64: they are in two sections, and only the connection names its state.
		const within = (name: string) => container.querySelector(`section[aria-label="${name}"]`)?.textContent;
		expect(within('Main ports')).not.toContain('established');
		expect(within('Open connections')).toContain('TCP · established');
		expect(within('Open connections')).toContain('93.184.216.34:443');
	});

	// Phase 64: no card and no line between rows. The row's own height separates it from the next,
	// and the wash under the pointer shows where it ends. Still no box per row.
	it('draws neither lines nor boxes around its rows', () => {
		const row = rules('SocketList.svelte', '.row');
		expect(row).not.toMatch(/border(-top|-bottom)?:|background:/);
	});

	it('washes the row under the pointer in a quiet ink tint instead of ringing it', () => {
		const hover = rule('SocketList.svelte', '.row:hover,\n\t.row.hot');
		expect(hover).toContain('background-color: var(--color-row-wash)');
		expect(hover).not.toContain('border');
	});

	it('sticks the header to the top of the scroll', () => {
		const headers = rule('SocketList.svelte', '.headers');
		expect(headers).toContain('position: sticky');
		// Phase 64: right under the group's own heading, which sticks to the very top.
		expect(headers).toContain('top: calc(var(--row-height) - var(--scroll-inset-top, 0px))');
		/* An opaque background, or the rows would scroll *through* the legend. Phase 64: the
		   list sits on the page itself, so the legend is opaque in the canvas colour. */
		expect(headers).toContain('background: var(--color-canvas)');
	});

	it('does not clip itself, which would defeat the sticky header', () => {
		expect(rule('SocketList.svelte', '.sockets-table')).not.toContain('overflow');
	});

	it('gives the address column the data face and fixed-width figures', () => {
		expect(rule('SocketList.svelte', '.address .line1')).toContain(
			'font-variant-numeric: tabular-nums'
		);
	});
});

// --------------------------------------------------------------------------- ProcessList

function proc(pid: number, label: string, overrides = {}) {
	return {
		pid,
		ppid: 1,
		label,
		uid: 1000,
		start_time: 1000 + pid,
		memory_kilobytes: 100_000,
		memory_exact: true,
		exe: '/usr/bin/thing',
		cpu_percent: 1.5,
		threads: 12,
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
		processes: [proc(100, 'main')],
		memory_kilobytes: 300_000,
		memory_exact: true,
		is_system: false,
		cpu_percent: 4.5,
		started_ticks: 60_000,
		threads: 12,
		...overrides
	};
}

function listing(overrides: Partial<ProcessListing> = {}): ProcessListing {
	return {
		groups: [group()],
		current_uid: 1000,
		has_inexact_memory: false,
		has_cpu_baseline: true,
		boot_time_epoch: 1_784_711_569,
		ticks_per_second: 100,
		system: null,
		...overrides
	};
}

function processProps(overrides: Record<string, unknown> = {}) {
	return {
		listing: listing(),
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

// Phase 61C rebuilt Running as a real `<table>` (the Running mockup): the same "one table, not
// a stack of cards" truths, read off table structure instead of the old div grid.
describe('ProcessList is one table, not a stack of cards', () => {
	it('puts the header and every group inside a single table', () => {
		const { container } = render(ProcessList, processProps());
		expect(container.querySelectorAll('table')).toHaveLength(1);
		expect(container.querySelector('table > thead')).not.toBeNull();
		expect(container.querySelector('table > tbody > tr.group')).not.toBeNull();
	});

	it('gives no group a surface of its own', () => {
		const { container } = render(ProcessList, processProps());
		for (const row of container.querySelectorAll('.group')) {
			expect(row.classList.contains('surface')).toBe(false);
		}
	});

	/*
	 * The system list is the same table with a section the user asked to see, so the toggle is
	 * a band inside the table rather than a button standing next to it.
	 */
	it('keeps the system-processes band inside the same table', () => {
		const system = group({ key: 'system:sshd', name: 'sshd', is_system: true });
		const { container } = render(
			ProcessList,
			processProps({ listing: listing({ groups: [group(), system] }) })
		);
		expect(container.querySelector('table > tbody.system .system-toggle')).not.toBeNull();
	});

	it('names the packaging origin as quiet text beside the name, not a badge', () => {
		const { container } = render(ProcessList, processProps());
		expect(container.querySelector('tr.group .origin')?.textContent?.trim()).not.toBe('');
		expect(container.querySelector('tr.group .badge')).toBeNull();
	});

	// Phase 64: the rows stand on the page with no line between them.
	it('draws neither lines nor boxes around its cells', () => {
		expect(rule('ProcessList.svelte', 'td')).not.toMatch(/border(-top|-bottom)?:|background:/);
	});

	/* Scoped to the row under the pointer: an expanded process lights up itself, not its app. */
	it('steps only the row under the pointer to a quiet wash', () => {
		const hover = rule('ProcessList.svelte', 'tbody tr:hover td,\n\ttbody tr.hot td,\n\ttbody tr.menu-open td');
		expect(hover).toContain('background');
		expect(hover).not.toContain('transform');
	});

	it('sticks the header, so the sort arrow stays visible in a long list', () => {
		const headers = rule('ProcessList.svelte', 'th');
		expect(headers).toContain('position: sticky');
		expect(headers).toContain('top: calc(-1 * var(--scroll-inset-top, 0px))');
	});

	/* `overflow-x: auto` on the section used to make it the scroll container. */
	it('leaves the scrolling to the app, not to the section', () => {
		expect(rule('ProcessList.svelte', '.running')).not.toContain('overflow');
	});

	it.each(['.figure', '.pid'])('gives %s fixed-width figures', (selector) => {
		expect(rule('ProcessList.svelte', selector)).toContain('font-variant-numeric: tabular-nums');
	});
});

// -------------------------------------------------------------- StackList / ContainerRow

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

function containerProps(overrides: Record<string, unknown> = {}) {
	return {
		container: CONTAINER,
		sample: null,
		busy: false,
		onStart: vi.fn(),
		onStop: vi.fn(),
		onRestart: vi.fn(),
		onLogs: vi.fn(),
		onEnv: vi.fn(),
		onDelete: vi.fn(),
		...overrides
	};
}

function stackProps(overrides: Record<string, unknown> = {}) {
	return {
		stacks: [{ project: 'shop', containers: [CONTAINER, { ...CONTAINER, id: 'ccc', name: 'db' }] }],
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

describe('a Compose stack is one surface holding its containers', () => {
	it('gives the stack an edge and the rows none', () => {
		const { container } = render(StackList, stackProps());
		expect(container.querySelectorAll('.stack')).toHaveLength(1);
		expect(container.querySelectorAll('[data-testid="container-row"]')).toHaveLength(2);
		expect(container.querySelector('.stack')?.classList.contains('surface')).toBe(false);
	});

	// Phase 61D: Docker joined the ruled grammar — every row carries its own hairline below,
	// and the hover is the neutral ink wash every other list uses, not a section tint.
	// Phase 64: the rows lost their hairline with the card they were cut from.
	it('draws neither lines nor boxes around its rows', () => {
		expect(rule('ContainerRow.svelte', '.row')).not.toMatch(/border(-top|-bottom)?:|background:/);
	});

	it('washes the container row in the neutral ink tint on hover', () => {
		expect(rule('ContainerRow.svelte', '.row:hover,\n\t.row.hot')).toContain('background-color: var(--color-row-wash)');
	});
});

describe('container state is a measurement, not a verdict', () => {
	/*
	 * Phase 23D, reversal #4: the dot is gone, and the badge's own tone carries what it used to
	 * mark. `running` is `--state-active`, the same categorical family a socket's state reads
	 * from — no dot left to mark liveness beside it.
	 */
	it('tones a running container active, with no dot beside it', () => {
		const { container } = render(ContainerRow, containerProps());
		const badge = container.querySelector('.state .badge');
		expect(badge).toHaveClass('active');
		expect(container.querySelector('.state .dot')).toBeNull();
		expect(screen.getByText('running')).toBeInTheDocument();
	});

	it('leaves a clean exit neutral', () => {
		const { container } = render(
			ContainerRow,
			containerProps({
				container: { ...CONTAINER, state: 'exited' as const, status: 'Exited (0)' }
			})
		);
		const badge = container.querySelector('.state .badge');
		expect(badge).toHaveClass('neutral');
		expect(container.querySelector('.state .dot')).toBeNull();
	});

	it('carries a failed exit as danger on the state word itself, matching the exit badge', () => {
		const { container } = render(
			ContainerRow,
			containerProps({
				container: { ...CONTAINER, state: 'exited' as const, status: 'Exited (1)' }
			})
		);
		const badge = container.querySelector('.state .badge');
		expect(badge).toHaveClass('danger');
	});

	/* `--accent` was deleted in 19A; the old rule had been falling back to the border colour. */
	it('reads no accent variable, which no longer exists', () => {
		expect(styles('ContainerRow.svelte')).not.toContain('--accent');
	});

	it('gives the CPU and memory columns fixed-width figures', () => {
		expect(rule('ContainerRow.svelte', '.cpu,\n\t.memory')).toContain(
			'font-variant-numeric: tabular-nums'
		);
	});
});

// -------------------------------------------------------------------------- across all three

describe('the table treatment is the same one everywhere', () => {
	const TABLES = ['SocketList.svelte', 'ProcessList.svelte', 'ContainerRow.svelte'];

	/*
	 * ProcessList's rows carry more per row than the other two — a bar, a metric figure and a
	 * disclosure chevron beneath a fixed row height — and Phase 23D found forty of them at the
	 * shared scale's tighter value read as one solid block with a header on top, so its rows
	 * pad from `--space-3` on both axes rather than the pair the other tables share.
	 */
	it('SocketList.svelte sizes its two-line rows from the tall row token', () => {
		expect(rules('SocketList.svelte', '.row')).toContain('min-height: var(--row-height-tall)');
	});

	// Phase 61D: ContainerRow is a ruled row at the tall row height. Phase 64: padded by the
	// bleed, so the text keeps the page's edge and the hover reaches past it.
	it('ContainerRow.svelte sizes its two-line rows from the tall row token', () => {
		expect(rule('ContainerRow.svelte', '.row')).toContain('min-height: var(--row-height-tall)');
		expect(rule('ContainerRow.svelte', '.row')).toContain('padding: var(--space-2) var(--bleed)');
	});

	// Phase 61C: Running is a `<table>`; Phase 64 gave it the row height of a list with app icons, and its column heads use
	// the shared `.spec-label` (faint, condensed caps) rather than a private copy of that style.
	it('ProcessList.svelte sizes its rows from the row-height token and pads from the scale', () => {
		const cell = rule('ProcessList.svelte', 'td');
		expect(cell).toContain('height: var(--row-height-app)');
		expect(cell).toContain('padding: 0 var(--space-3)');
	});

	it('SocketList.svelte sets its column names in faint sentence case at the caption size', () => {
		const header = rule('SocketList.svelte', '.header');
		expect(header).toContain('--color-ink-faint');
		// Phase 61D: sentence case at the caption size, not 11px caps.
		expect(header).toContain('font-size: var(--text-xs)');
		expect(header).toContain('letter-spacing: var(--tracking-xs)');
		expect(header).not.toContain('text-transform: uppercase');
	});

	it('ProcessList.svelte sets its column names with the shared .spec-label', () => {
		const { container } = render(ProcessList, processProps());
		const heads = [...container.querySelectorAll('thead th:not(.actions)')];
		for (const th of heads) {
			expect(th.classList.contains('spec-label') || th.querySelector('.spec-label') !== null).toBe(true);
		}
	});

	it.each(TABLES)('%s guards its hover transition for reduced motion', (name) => {
		expect(styles(name)).toContain('prefers-reduced-motion');
	});
});
