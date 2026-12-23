/**
 * Phase 23D — the three tables gain identity.
 *
 * Ports read empty: a port number, a bare `tcp`, a process name with no binary behind it. This
 * phase gives the transport its own tone, a listening port its registry entry (when one exists),
 * and a process its binary path — each printed as exactly the fact it is and nothing more. The
 * Docker table's own state word gains a tone and loses the dot beside it (reversal #4): one mark
 * per state, not two.
 *
 * These assertions are largely re-verified where the fixtures they touch already live —
 * `tests/phase-19d/tables.test.ts`, `tests/phase-21b/TableAlignment.test.ts`,
 * `tests/phase-22c/Columns.test.ts` — but the plan names this file explicitly, and a phase's
 * behaviour deserves one place that states it directly rather than only as a side effect of
 * fixtures updated for something else.
 */
import { fireEvent, render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import ContainerRow from '../../src/lib/ContainerRow.svelte';
import ProcessList from '../../src/lib/ProcessList.svelte';
import SocketList from '../../src/lib/SocketList.svelte';
import type { AppGroup, Container, ProcessListing, Socket, SortColumn } from '../../src/lib/types';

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

/**
 * The grid cells of a row, with `display: contents` wrappers unwrapped — see
 * `tests/phase-21b/TableAlignment.test.ts` for why `ProcessList`'s disclosure button needs this.
 */
function cells(row: Element | null): Element[] {
	if (!row) return [];
	return [...row.children].flatMap((child) =>
		child.classList.contains('disclosure') ? [...child.children] : [child]
	);
}

// ------------------------------------------------------------------------------- SocketList

function socket(overrides: Partial<Socket> = {}): Socket {
	return {
		protocol: 'tcp',
		local: '0.0.0.0:631',
		remote: null,
		state: 'listen',
		uid: 0,
		user: 'root',
		inode: 100,
		holders: [],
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

// Phase 64: the transport is named in words on the port's muted line. IPv4 and IPv6 are one row
// there, told apart by the addresses beside it.
describe('the protocol line carries the transport it names', () => {
	it.each(['tcp', 'tcp6', 'udp', 'udp6'] as const)('%s sockets name their transport', async (protocol) => {
		const { container } = render(SocketList, socketProps({ sockets: [socket({ protocol })] }));
		// UDP ports are a section of their own, closed until asked for.
		const closed = container.querySelector('h2 [aria-expanded="false"]');
		if (closed) await fireEvent.click(closed);
		expect(container.querySelector('.port .meta .kind')?.textContent).toMatch(
			new RegExp(`^${protocol.slice(0, 3).toUpperCase()}$`)
		);
	});
});

describe('the registration line names a registry entry, never a program', () => {
	it('reads "registered for" and the registry name, on the row and nowhere it does not belong', () => {
		const { container } = render(
			SocketList,
			socketProps({ sockets: [socket({ registered_service: 'IPP' })] })
		);
		const line2 = container.querySelector('.port .meta .service');
		expect(line2?.textContent).toBe('registered for IPP');
		// A registration is a fact about the port number, not a claim about this machine: it
		// must never be dressed up as "this is CUPS".
		expect(line2?.textContent).not.toMatch(/this is/i);
	});

	it('prints no service line for a port with no registry entry', () => {
		const { container } = render(
			SocketList,
			socketProps({ sockets: [socket({ registered_service: null })] })
		);
		expect(container.querySelector('.port .meta .service')).toBeNull();
	});
});

describe('the exe line is absent, never blank, when there is nothing honest to show', () => {
	it('prints the binary path when every holder agrees on it', () => {
		const { container } = render(
			SocketList,
			socketProps({
				sockets: [
					socket({
						holders: [
							{ pid: 10, comm: 'cupsd', start_time: 1, exe: '/usr/sbin/cupsd', cmdline: [] }
						]
					})
				]
			})
		);
		expect(container.querySelector('.process .exe-path')?.textContent).toBe('/usr/sbin/cupsd');
	});

	it('shows no exe line at all when the holder has none', () => {
		const { container } = render(
			SocketList,
			socketProps({
				sockets: [
					socket({ holders: [{ pid: 10, comm: 'cupsd', start_time: 1, exe: null, cmdline: [] }] })
				]
			})
		);
		expect(container.querySelector('.process .exe-path')).toBeNull();
	});

	it('shows no exe line when two holders disagree on their binary', () => {
		const { container } = render(
			SocketList,
			socketProps({
				sockets: [
					socket({
						holders: [
							{ pid: 10, comm: 'a', start_time: 1, exe: '/usr/bin/a', cmdline: [] },
							{ pid: 11, comm: 'b', start_time: 1, exe: '/usr/bin/b', cmdline: [] }
						]
					})
				]
			})
		);
		expect(container.querySelector('.process .exe-path')).toBeNull();
	});
});

// ------------------------------------------------------------------------------- ContainerRow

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

describe('the container state badge carries a tone and drops the dot — reversal #4', () => {
	it.each([
		['running', 'active'],
		['created', 'transient'],
		['restarting', 'transient'],
		['paused', 'transient']
	] as const)('%s tones the state badge %s', (state, tone) => {
		const { container } = render(
			ContainerRow,
			containerProps({ container: { ...CONTAINER, state } })
		);
		expect(container.querySelector('.state .badge')).toHaveClass(tone);
	});

	it('leaves a clean exit neutral and a failed one danger, matching the exit badge', () => {
		const clean = render(
			ContainerRow,
			containerProps({ container: { ...CONTAINER, state: 'exited', status: 'Exited (0)' } })
		);
		expect(clean.container.querySelector('.state .badge')).toHaveClass('neutral');

		const failed = render(
			ContainerRow,
			containerProps({ container: { ...CONTAINER, state: 'exited', status: 'Exited (1)' } })
		);
		expect(failed.container.querySelector('.state .badge')).toHaveClass('danger');
	});

	it('draws no dot anywhere in the row, for any state', () => {
		for (const state of ['running', 'created', 'exited'] as const) {
			const { container } = render(
				ContainerRow,
				containerProps({ container: { ...CONTAINER, state, status: 'Exited (0)' } })
			);
			expect(container.querySelector('.dot')).toBeNull();
		}
	});
});

describe('a published port formats as host→container/protocol', () => {
	it('drops the 0.0.0.0 "every interface" address as noise', () => {
		const { container } = render(
			ContainerRow,
			containerProps({
				container: {
					...CONTAINER,
					ports: [{ host_ip: '0.0.0.0', host_port: 8080, container_port: 80, protocol: 'tcp' }]
				}
			})
		);
		expect(container.querySelector('.port')?.textContent).toBe('8080→80/tcp');
	});

	it('keeps a real bind address, since it is information and not noise', () => {
		const { container } = render(
			ContainerRow,
			containerProps({
				container: {
					...CONTAINER,
					ports: [
						{ host_ip: '127.0.0.1', host_port: 5432, container_port: 5432, protocol: 'tcp' }
					]
				}
			})
		);
		expect(container.querySelector('.port')?.textContent).toBe('127.0.0.1:5432→5432/tcp');
	});
});

// ------------------------------------------------------------------------------- ProcessList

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

describe('CPU% and MEM% take the same load ramp the cores use', () => {
	it('colours a group at the machine memory percent, not the on-screen share', () => {
		const { container } = render(
			ProcessList,
			processProps({
				listing: listing({
					groups: [group({ memory_kilobytes: 9_000_000 })],
					system: {
						memory_total_kilobytes: 10_000_000,
						memory_available_kilobytes: 1_000_000,
						swap_total_kilobytes: 0,
						swap_used_kilobytes: 0,
						memory_cached_kilobytes: 0,
						memory_free_kilobytes: 1_000_000,
						load_average: [0, 0, 0],
						core_count: 4,
						nr_threads: 320
					}
				})
			})
		);
		// 90% of the machine — the critical tier — even though it is the only group on screen and
		// so would be 100% of the "biggest visible app" the bar fraction uses.
		const memory = container.querySelector('tr.group .figure.memory') as HTMLElement;
		expect(memory.style.color).toBe('var(--load-critical)');
	});

	// Phase 24F's alarmColor() only ever asserts the one alarm colour (`--load-critical`) or
	// leaves the inline style unset — there is no longer a distinct "never measured" tint, since
	// memoryPercent() returning null and a genuinely low reading now read identically: neutral
	// class-default text (see tests/phase-24c/MiniMeter.test.ts).
	it('leaves memory uncoloured, not faint-ink, when there is no system total', () => {
		const { container } = render(
			ProcessList,
			processProps({ listing: listing({ system: null }) })
		);
		const memory = container.querySelector('tr.group .figure.memory') as HTMLElement;
		expect(memory.style.color).toBe('');
	});
});

// ------------------------------------------------------------------- tabular numeric columns

describe('every numeric column across the three tables is tabular and right-aligned', () => {
	it.each([
		['SocketList.svelte', '.address .line1'],
		['SocketList.svelte', '.pid'],
		['ProcessList.svelte', '.pid'],
		// Phase 61C: every figure in the Running table (CPU, Memory, Disk I/O, Processes) is one
		// `.figure` rule.
		['ProcessList.svelte', '.figure'],
		['ContainerRow.svelte', '.cpu,\n\t.memory']
	])('%s %s sets tabular figures', (name, selector) => {
		expect(rule(name, selector)).toContain('font-variant-numeric: tabular-nums');
	});

	it('ContainerRow .cpu,.memory is right-aligned', () => {
		expect(rule('ContainerRow.svelte', '.cpu,\n\t.memory')).toContain(
			'text-align: right'
		);
	});
});

// ------------------------------------------------------------------- the 21B contract, still

describe('header cell count still equals row cell count after this phase', () => {
	it('SocketList', () => {
		const { container } = render(SocketList, socketProps());
		expect(cells(container.querySelector('.headers')).length).toBe(
			cells(container.querySelector('.row')).length
		);
	});

	it('ProcessList', () => {
		const { container } = render(ProcessList, processProps());
		expect(cells(container.querySelector('.headers')).length).toBe(
			cells(container.querySelector('.group > .row')).length
		);
	});
});
