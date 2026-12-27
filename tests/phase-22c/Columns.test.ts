/**
 * Phase 22C — the columns themselves: what they hold, how they line up, and what they say
 * when there is nothing to say.
 *
 * 21B established the mechanism — a legend and its rows on one `grid-template-columns`, numeric
 * cells right-aligned and set in fixed-width figures — and this phase spends it. Three of the
 * four tables gained a column (Threads, Age) or a resolved value (a login name instead of a
 * uid), and every one of those additions is a new way for a cell to be empty.
 *
 * Which is what most of this file is about. **A blank cell is not an answer.** It reads as a
 * value that failed to load, and in a table where three quarters of the rows genuinely cannot be
 * measured, that is the difference between an honest report and a broken screen. So: a uid with
 * no passwd entry renders `uid 989`, a container that publishes nothing renders an em dash, an
 * application whose thread count could not be read renders a dash — never nothing.
 *
 * Source-level assertions where jsdom cannot help: it has no layout engine, so `text-align` and
 * a track list come from the stylesheet on disk rather than from a computed box that does not
 * exist. The rendered assertions here are about *structure* and *text*, which is exactly what
 * reading the source cannot see.
 */
import { fireEvent, render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import ContainerRow from '../../src/lib/ContainerRow.svelte';
import DiskTree from '../../src/lib/DiskTree.svelte';
import ProcessList from '../../src/lib/ProcessList.svelte';
import SocketList from '../../src/lib/SocketList.svelte';
import StackList from '../../src/lib/StackList.svelte';
import type {
	AppGroup,
	Container,
	DiskEntry,
	DiskLevel,
	GroupedProcess,
	ProcessListing,
	Socket,
	SortColumn
} from '../../src/lib/types';

const LIB = join(process.cwd(), 'src/lib');

function styles(name: string): string {
	return readFileSync(join(LIB, name), 'utf8').match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
}

/** The declaration block for one selector, matched at the start of a line. */
function rule(name: string, selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return styles(name).match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

/**
 * The grid cells of a row, with `display: contents` wrappers unwrapped.
 *
 * `ProcessList` wraps its row in a button so the whole row is one click target; `display:
 * contents` removes that button's box, so its children are the grid items. Counting DOM
 * children naively reports one cell where there are eleven.
 */
function cells(row: Element | null): Element[] {
	if (!row) return [];
	return [...row.children].flatMap((child) =>
		child.classList.contains('disclosure') ? [...child.children] : [child]
	);
}

// ------------------------------------------------------------------------------- fixtures

function socket(overrides: Partial<Socket> = {}): Socket {
	return {
		protocol: 'tcp',
		local: '127.0.0.1:8080',
		remote: null,
		state: 'listen',
		uid: 1000,
		user: 'tester',
		inode: 53180,
		holders: [{ pid: 2000, comm: 'python3', start_time: 4500, exe: null, cmdline: [] }],
		registered_service: null,
		dev_service: null,
		...overrides
	};
}

function socketProps(overrides: Record<string, unknown> = {}) {
	return {
		sockets: [socket()],
		currentUid: 1000,
		showConnections: false,
		onRequestFree: vi.fn(),
		...overrides
	};
}

function member(pid: number, overrides: Partial<GroupedProcess> = {}): GroupedProcess {
	return {
		pid,
		ppid: 1,
		label: `worker-${pid}`,
		uid: 1000,
		start_time: 1000 + pid,
		memory_kilobytes: 100_000,
		memory_exact: true,
		exe: '/usr/bin/thing',
		cpu_percent: 1.5,
		threads: 6,
		...overrides
	};
}

function group(overrides: Partial<AppGroup> = {}): AppGroup {
	return {
		key: 'desktop:com.example.Thing',
		name: 'Thing',
		icon: null,
		icon_data_uri: null,
		origin: { kind: 'deb' },
		signal: 'exe_path',
		processes: [member(100), member(101)],
		memory_kilobytes: 200_000,
		memory_exact: true,
		is_system: false,
		cpu_percent: 4.5,
		started_ticks: 60_000,
		threads: 12,
		...overrides
	};
}

function processProps(groups: AppGroup[] = [group()]) {
	const listing: ProcessListing = {
		groups,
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
		onDialogOpenChange: vi.fn()
	};
}

function container(overrides: Partial<Container> = {}): Container {
	return {
		id: 'aaaaaaaaaaaabbbb',
		name: 'shop-web-1',
		image: 'nginx:alpine',
		state: 'running',
		status: 'Up 2 hours',
		ports: [],
		project: 'shop',
		service: 'web',
		created_epoch: Math.floor(Date.now() / 1000) - 7200,
		...overrides
	};
}

function containerProps(overrides: Partial<Container> = {}) {
	return {
		container: container(overrides),
		sample: null,
		busy: false,
		onStart: vi.fn(),
		onStop: vi.fn(),
		onRestart: vi.fn(),
		onLogs: vi.fn(),
		onEnv: vi.fn(),
		onDelete: vi.fn()
	};
}

function stackProps() {
	return {
		stacks: [{ project: 'shop', containers: [container()] }],
		samples: {},
		busy: null,
		onStart: vi.fn(),
		onStop: vi.fn(),
		onRestart: vi.fn(),
		onLogs: vi.fn(),
		onEnv: vi.fn(),
		onDelete: vi.fn(),
		onStackAction: vi.fn()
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

function diskProps() {
	const root = diskEntry({ name: 'tester', path: '/home/tester', child_count: 4 });
	const level: DiskLevel = { entry: root, children: [diskEntry()], breadcrumb: [root] };
	return { level, complete: true, onOpen: vi.fn(), onExpand: vi.fn(), onRequestDelete: vi.fn() };
}

// ------------------------------------------------- a legend cell for every cell in the row

describe('a table names as many columns as it has', () => {
	// Phase 61C: a real `<table>` — the header, an application row and an expanded process row
	// all carry the same six cells, so a process lands under its application's columns.
	it('ProcessList', () => {
		const { container: dom } = render(ProcessList, processProps());

		const headers = dom.querySelectorAll('thead th');
		const row = dom.querySelectorAll('tr.group:first-child > td');

		expect(headers).toHaveLength(row.length);
		expect([...headers].some((th) => th.textContent?.trim() === 'Processes')).toBe(true);
	});

	it('an expanded process lands in the same columns as the application above it', async () => {
		const { container: dom } = render(ProcessList, processProps());
		expect(dom.querySelector('tr.process')).toBeNull(); // collapsed by default

		await fireEvent.click(dom.querySelector('button.disclose') as HTMLElement);

		const header = dom.querySelectorAll('thead th').length;
		for (const row of dom.querySelectorAll('tr.process')) {
			expect(row.querySelectorAll('td')).toHaveLength(header);
		}
	});

	it('SocketList', () => {
		const { container: dom } = render(SocketList, socketProps());

		expect(cells(dom.querySelector('.headers'))).toHaveLength(
			cells(dom.querySelector('.row')).length
		);
	});

	it('the Docker table, whose Age column went into State in phase 64', () => {
		const { container: dom } = render(StackList, stackProps());

		const headers = cells(dom.querySelector('.headers'));
		const row = cells(dom.querySelector('[data-testid="container-row"]'));

		expect(headers).toHaveLength(row.length);
		expect([...headers].some((cell) => cell.textContent?.trim() === 'Age')).toBe(false);
		expect(dom.querySelector('.state')?.getAttribute('title')).toMatch(/Created .+ ago\.$/);
	});

	it('DiskTree, which gained no column and was not made to', () => {
		// Phase 59 split `.headers` into `.header-cols` (the column labels) and `.selection-bar`
		// (select-all's partner, "Delete selected") — the column-label cells now live one level
		// deeper, so this targets `.header-cols` rather than `.headers` itself.
		const { container: dom } = render(DiskTree, { props: diskProps() });

		expect(cells(dom.querySelector('.header-cols'))).toHaveLength(4);
		expect(cells(dom.querySelector('.row'))).toHaveLength(4);
	});
});

// ------------------------------------------------------- numeric columns, one rule for all

describe('a column of numbers is right-aligned and set in fixed-width figures', () => {
	it.each([
		['ContainerRow.svelte', '.cpu,\n\t.memory']
	])('%s (%s)', (name, selector) => {
		const declarations = rule(name, selector);

		expect(declarations).toContain('text-align: right');
		expect(declarations).toContain('font-variant-numeric: tabular-nums');
		// Phase 61D: the UI face's tabular numerals, as Running's since 61C — mono is for paths,
		// versions, pids and unit ids.
		expect(declarations).not.toContain('font-family: var(--font-data)');
	});

	it('puts the CPU and Memory headers over the last digit', () => {
		// ProcessList right-aligns every header and opts the name column out; StackList marks
		// the numeric ones, which is what puts them over their own digits.
		expect(rule('StackList.svelte', '.header.numeric,\n\t.header.actions')).toContain(
			'text-align: right'
		);
		for (const name of ['CPU', 'Memory']) {
			expect(readFileSync(join(LIB, 'StackList.svelte'), 'utf8')).toMatch(
				new RegExp(`<span class="header numeric"[^>]*>(${name}|\\{t\\('${name}'\\)\\})</span>`)
			);
		}
	});

	// Phase 61C: every figure in a Running row — CPU, Memory, Disk I/O, Processes — is one
	// `.figure` rule, so no column can drift into a second tier of size or colour.
	it('sets Disk I/O at the size of the figures beside it', () => {
		const figure = rule('ProcessList.svelte', '.figure');
		expect(figure).toContain('font-size: var(--text-sm)');
		expect(figure).toContain('color: var(--color-ink)');
	});

	it('brightens a header through one token and not two names for it', () => {
		const sort = rule('ProcessList.svelte', '.sort:hover,\n\t.sort.active');
		expect(sort).toContain('var(--color-ink)');
		expect(sort).not.toContain('var(--text)');
	});
});

// -------------------------------------------------------------- a cell is never left blank

describe('a cell says what it does not know rather than saying nothing', () => {
	// Phase 30 removed the Threads column outright (with Fds and Procs), so the three tests that
	// used to live here — a thread count read as a dash, why it was missing, a partial-group
	// marker — have nothing left to assert against; there is no `.threads` cell in the DOM to
	// query. The pattern they proved (say why, don't leave it blank) survives elsewhere: Disk
	// I/O's own dash still carries an explanatory title, unchanged by this phase.

	it('falls back to the uid when the account database has no name for it', () => {
		const { container: dom } = render(
			SocketList,
			socketProps({ sockets: [socket({ uid: 989, user: null, holders: [] })] })
		);

		const owner = dom.querySelector('.row .owner');
		expect(owner?.textContent?.trim()).toBe('uid 989');
		expect(owner?.textContent?.trim()).not.toBe('');
	});

	it('shows the resolved name when there is one, with the uid behind it', () => {
		const { container: dom } = render(
			SocketList,
			socketProps({ sockets: [socket({ uid: 989, user: 'systemd-resolve', holders: [] })] })
		);

		const owner = dom.querySelector('.row .owner');
		expect(owner?.textContent?.trim()).toBe('systemd-resolve');
		// The number is the fact and the name is a lookup, so the number stays reachable.
		expect(owner?.getAttribute('title')).toBe('systemd-resolve — uid 989');
	});

	it('still says "you" for the current user, whatever the name is', () => {
		const { container: dom } = render(
			SocketList,
			socketProps({ sockets: [socket({ uid: 1000, user: 'tester' })], currentUid: 1000 })
		);

		expect(dom.querySelector('.row .owner')?.textContent?.trim()).toBe('you');
	});

	it('names root even on a machine whose passwd file could not be read', () => {
		const { container: dom } = render(
			SocketList,
			socketProps({ sockets: [socket({ uid: 0, user: null, holders: [] })] })
		);

		expect(dom.querySelector('.row .owner')?.textContent?.trim()).toBe('root');
	});

	it('renders an em dash for a container that publishes no ports', () => {
		const { container: dom } = render(ContainerRow, containerProps({ ports: [] }));

		const ports = dom.querySelector('.ports');
		expect(ports?.textContent?.trim()).toBe('—');
		expect(ports?.children.length).toBe(1);
	});

	it('renders the published ports when there are some, and no dash beside them', () => {
		const { container: dom } = render(
			ContainerRow,
			containerProps({
				ports: [{ host_ip: '0.0.0.0', host_port: 8080, container_port: 80, protocol: 'tcp' }]
			})
		);

		const ports = dom.querySelector('.ports');
		expect(ports?.textContent).toContain('8080');
		expect(ports?.querySelector('.none')).toBeNull();
	});
});

// ----------------------------------------------------------------- colour that reports, not grades

describe('a state is coloured to be found, never to be graded', () => {
	// Phase 61D: the state is a word on the address's muted second line, not a tinted badge —
	// which keeps this describe's rule by construction: nothing is coloured, so nothing grades.
	it.each([
		['established', 'established'],
		['time_wait', 'time-wait'],
		['close_wait', 'close-wait'],
		['syn_sent', 'syn-sent']
	] as const)('a %s socket names its state in words, with no tone', (state, label) => {
		const { container: dom } = render(
			SocketList,
			socketProps({ sockets: [socket({ state, remote: '10.0.0.1:443' })], search: 'tcp' })
		);

		const kind = dom.querySelector('.nested .port .kind');
		expect(kind?.textContent).toContain(label);
		for (const tone of ['open', 'active', 'transient', 'safe', 'check-first', 'danger']) {
			expect(dom.querySelector(`.row .${tone}`)).toBeNull();
		}
	});

	it('says a state code it does not recognise as a number, without pretending to know it', () => {
		const { container: dom } = render(
			SocketList,
			socketProps({ sockets: [socket({ state: { unknown: 42 } })], search: 'tcp' })
		);

		expect(dom.querySelector('.nested .port .kind')?.textContent).toContain('state 42');
	});

	it('keeps the state tones out of the classification palette', () => {
		// The Danger/Classification Split, as a source assertion: the three tones read from
		// `--state-*` and never from the Safe/Check-First fills or from danger.
		const badge = styles('Badge.svelte');

		for (const tone of ['open', 'active', 'transient']) {
			const declarations = rule('Badge.svelte', `.${tone}`);
			expect(declarations).toContain(`var(--state-${tone})`);
			expect(declarations).not.toContain('--color-safe');
			expect(declarations).not.toContain('--color-check');
			expect(declarations).not.toContain('--color-danger');
		}

		// And no raw hue in the component: the values live in app.css, per the 19A rule.
		expect(badge).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
	});

	it('defines every state tone for both grounds', () => {
		const css = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');
		const light = css.match(/@media \(prefers-color-scheme: light\)([\s\S]*?)\n}/)?.[1] ?? '';

		for (const tone of ['open', 'active', 'transient']) {
			expect(css).toContain(`--state-${tone}:`);
			expect(light).toContain(`--state-${tone}:`);
		}
	});
});

// ------------------------------------------------------------------------ the exit code

describe('a stopped container says how it stopped', () => {
	it('leaves a clean exit alone', () => {
		const { container: dom } = render(
			ContainerRow,
			containerProps({ state: 'exited', status: 'Exited (0) 3 hours ago' })
		);

		// A container that finished its job is not a problem, and there is nothing to colour.
		expect(dom.querySelectorAll('.state .badge')).toHaveLength(1);
	});

	it('marks a container the kernel killed, and says so in a word', () => {
		const { container: dom } = render(
			ContainerRow,
			containerProps({ state: 'exited', status: 'Exited (137) 3 hours ago' })
		);

		const badges = [...dom.querySelectorAll('.state .badge')];
		// Phase 64: one badge, and it says the outcome rather than "exited" beside it.
		expect(badges).toHaveLength(1);
		expect(badges[0].textContent?.trim()).toBe('killed (137)');
		// Check-First, not danger: worth a look, but nothing here is about to be undone.
		expect(badges[0].classList.contains('check-first')).toBe(true);
		expect(badges[0].getAttribute('title')).toMatch(/sigkill/i);
	});

	it('calls any other non-zero exit what it is', () => {
		const { container: dom } = render(
			ContainerRow,
			containerProps({ state: 'exited', status: 'Exited (1) 2 minutes ago' })
		);

		const badges = [...dom.querySelectorAll('.state .badge')];
		expect(badges[0].textContent?.trim()).toBe('exit 1');
		expect(badges[0].classList.contains('danger')).toBe(true);
	});

	it('reads no exit code out of a running container', () => {
		const { container: dom } = render(ContainerRow, containerProps({ status: 'Up 2 hours' }));

		expect(dom.querySelectorAll('.state .badge')).toHaveLength(1);
	});
});

// -------------------------------------------------------------------- one banner, not one per row

describe('what the scan could not see is said once', () => {
	it('does not repeat the authentication sentence on every unattributed row', () => {
		const { container: dom } = render(
			SocketList,
			socketProps({
				sockets: [
					socket({ local: '0.0.0.0:21', inode: 1, uid: 0, user: 'root', holders: [] }),
					socket({ local: '0.0.0.0:22', inode: 2, uid: 0, user: 'root', holders: [] }),
					socket({ local: '0.0.0.0:23', inode: 3, uid: 0, user: 'root', holders: [] })
				]
			})
		);

		// Phase 61D: "not identified" is quiet faint text in the process cell, not a badge.
		const unattributed = [...dom.querySelectorAll('.process .not-identified')];
		expect(unattributed).toHaveLength(3);
		for (const cell of unattributed) {
			expect(cell.textContent?.trim()).toBe('not identified');
			expect(cell.textContent).not.toMatch(/needs authentication/i);
		}
	});

	it('keeps the reason available on the row that has it', () => {
		// Moved to the pointer, not deleted: the count and the button live in `IdentifyBanner`
		// directly above the table, and the per-row reason is still one hover away.
		const { container: dom } = render(
			SocketList,
			socketProps({ sockets: [socket({ uid: 0, user: 'root', holders: [] })] })
		);

		expect(dom.querySelector('.process .not-identified')?.getAttribute('title')).toMatch(
			/needs authentication/i
		);
	});

	it('says something else for a socket of the current user that could not be named', () => {
		// Authenticating would not help here — the holder exited between the two reads — so
		// offering it as the explanation would send somebody to a dialog for nothing.
		const { container: dom } = render(
			SocketList,
			socketProps({ sockets: [socket({ uid: 1000, holders: [] })], currentUid: 1000 })
		);

		expect(dom.querySelector('.process .not-identified')?.getAttribute('title')).toMatch(
			/exited between the two reads/i
		);
	});
});

// --------------------------------------------------------------------- the tracks themselves

describe('the width a column gets is the width its content needs', () => {
	it('stops the Disk name column from taking every spare pixel', () => {
		// The name track was the only flexible one, so on a wide window the share bar sat
		// marooned against the size with a void beside it.
		const tracks = rule('DiskTree.svelte', '.header-cols,\n\t.row');

		expect(tracks).toContain('minmax(8rem, 1fr) minmax(7rem, 0.7fr)');
	});

	it('gives the Ports table its width to the process names, not to the addresses', () => {
		// An address is short and fixed — `0.0.0.0:631` is eleven characters — and a process
		// name is not, so the flexible share now sits where the long strings actually are.
		const tracks = rule('SocketList.svelte', '.headers,\n\t.row');

		expect(tracks).toContain('minmax(9rem, 0.8fr)');
		expect(tracks).toContain('minmax(0, 1.6fr)');
		// Wide enough for `systemd-resolve`, which is what the owner column holds now.
		expect(tracks).toContain('8rem');
	});

	it('keeps the Docker contract in app.css where both components read it', () => {
		const css = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');

		expect(css).toMatch(/--container-row-columns:\s*1\.25rem minmax/);
		expect(rule('ContainerRow.svelte', '.row')).toContain('var(--container-row-columns)');
		expect(rule('StackList.svelte', '.headers')).toContain('var(--container-row-columns)');
	});
});
