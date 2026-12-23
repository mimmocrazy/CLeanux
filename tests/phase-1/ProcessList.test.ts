/**
 * Phase 1 — the application list, its columns, and its confirmation step.
 *
 * The load-bearing test here is that nothing is ever terminated without an explicit
 * confirmation. That is the project's guiding principle expressed as an assertion, so if a
 * future refactor makes "Quit" act immediately, this fails.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import ProcessList from '../../src/lib/ProcessList.svelte';
import type { AppGroup, ProcessListing, SortColumn } from '../../src/lib/types';

function process(pid: number, label: string, overrides = {}) {
	return {
		pid,
		ppid: 1,
		label,
		uid: 1000,
		start_time: 1000 + pid,
		memory_kilobytes: 100_000,
		memory_exact: true,
		exe: '/usr/lib/claude-desktop/claude-desktop',
		cpu_percent: 1.5,
		// Phase 22C. Nothing in this file asserts on the thread count; it is here because a
		// process without one is not a shape the backend produces.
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
		processes: [process(100, 'main'), process(101, 'renderer'), process(102, 'gpu-process')],
		memory_kilobytes: 300_000,
		memory_exact: true,
		is_system: false,
		cpu_percent: 4.5,
		started_ticks: 60_000,
		threads: 36,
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

/** Props with sensible defaults, so each test names only what it cares about. */
function props(overrides: Record<string, unknown> = {}) {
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

/** Application names in the order they are rendered. */
function renderedNames(): string[] {
	// Phase 61C: one `tr.group` per application row of the table; its name is `.app-name`.
	return Array.from(document.querySelectorAll('tbody tr.group .app-name')).map(
		(name) => name.textContent ?? ''
	);
}

/** Phase 61C: the expand control names the count and the application it opens. */
function disclosure(): HTMLElement {
	return screen.getByRole('button', { name: /^Show the \d+ processes of / });
}

/** Phase 61C: the less common verbs live behind the row's "More for X" menu. */
async function openMore(name: string) {
	await fireEvent.click(screen.getByRole('button', { name: `More for ${name}` }));
}

describe('ProcessList', () => {
	it('shows an application as one row, not one row per process', () => {
		render(ProcessList, props());

		expect(screen.getByText('Claude')).toBeInTheDocument();
		// Phase 61C: the count is both a column and the expand control's own name.
		expect(screen.getByRole('button', { name: 'Show the 3 processes of Claude' })).toBeInTheDocument();
		expect(renderedNames()).toEqual(['Claude']);
		expect(screen.queryByText('renderer')).not.toBeInTheDocument();
	});

	it('expands to reveal the individual processes', async () => {
		render(ProcessList, props());

		await fireEvent.click(disclosure());

		expect(screen.getByText('renderer')).toBeInTheDocument();
		expect(screen.getByText('gpu-process')).toBeInTheDocument();
	});

	it('does not terminate anything until the user confirms', async () => {
		// The guiding principle, as an assertion.
		const p = props();
		render(ProcessList, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Quit' }));

		expect(p.onTerminate).not.toHaveBeenCalled();
		expect(screen.getByRole('dialog')).toBeInTheDocument();
	});

	it('lists every process that will be terminated, before terminating', async () => {
		render(ProcessList, props());

		await fireEvent.click(screen.getByRole('button', { name: 'Quit' }));

		const dialog = screen.getByRole('dialog');
		for (const pid of ['100', '101', '102']) {
			expect(dialog).toHaveTextContent(pid);
		}
		expect(dialog).toHaveTextContent(/cannot be undone/i);
	});

	it('terminates only after confirmation, and reports what was chosen', async () => {
		const p = props();
		render(ProcessList, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Quit' }));
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Quit' }));

		expect(p.onTerminate).toHaveBeenCalledTimes(1);
		const [targets, force] = p.onTerminate.mock.calls[0];
		expect(targets.map((t: { pid: number }) => t.pid)).toEqual([100, 101, 102]);
		expect(force).toBe(false);
	});

	it('cancelling terminates nothing', async () => {
		const p = props();
		render(ProcessList, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Quit' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(p.onTerminate).not.toHaveBeenCalled();
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});

	it('tells the parent when a decision is pending, so refreshing can pause', async () => {
		// A list that reorders itself while the user is choosing what to end is dangerous.
		const p = props();
		render(ProcessList, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Quit' }));
		expect(p.onDialogOpenChange).toHaveBeenLastCalledWith(true);

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(p.onDialogOpenChange).toHaveBeenLastCalledWith(false);
	});

	it('can target a single process instead of the whole application', async () => {
		const p = props();
		render(ProcessList, p);

		await fireEvent.click(disclosure());
		const quitButtons = screen.getAllByRole('button', { name: 'Quit' });
		await fireEvent.click(quitButtons[1]);
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Quit' }));

		const [targets] = p.onTerminate.mock.calls[0];
		expect(targets).toHaveLength(1);
	});

	it('marks an approximate memory total rather than presenting it as exact', async () => {
		render(
			ProcessList,
			props({
				listing: listing({ groups: [group({ memory_exact: false })], has_inexact_memory: true })
			})
		);

		expect(screen.getAllByText(/≈/).length).toBeGreaterThan(0);

		// Phase 61C: the explanation is a note at the foot of the table, shown whenever a ≈ is.
		const notes = screen.getByRole('complementary', { name: 'Notes' });
		expect(notes).toHaveTextContent(/counts shared memory more than once/i);
	});

	it('keeps system processes out of the way until asked for', async () => {
		const system = group({
			key: 'name:systemd',
			name: 'Systemd',
			is_system: true,
			processes: [process(9, 'systemd', { uid: 0 })]
		});
		const p = props({ listing: listing({ groups: [group(), system] }) });
		render(ProcessList, p);

		expect(screen.queryByText('Systemd')).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: /show system processes/i }));

		expect(p.onShowSystemChange).toHaveBeenCalledWith(true);
	});

	describe('manual classification override', () => {
		it('moves an application the heuristic got wrong into the system list', async () => {
			const app = group({ name: 'Gsd-sharing', is_system: false });
			const p = props({ listing: listing({ groups: [app] }) });
			render(ProcessList, p);

			await openMore('Gsd-sharing');
			await fireEvent.click(screen.getByRole('menuitem', { name: /move gsd-sharing to the system list/i }));

			expect(p.onToggleSystemOverride).toHaveBeenCalledWith('desktop:com.anthropic.Claude', true);
		});

		it('respects an override already on record, without waiting for a click', () => {
			const app = group({ is_system: false });
			render(
				ProcessList,
				props({
					listing: listing({ groups: [app] }),
					systemOverrides: { [app.key]: true }
				})
			);

			expect(screen.queryByText('Claude')).not.toBeInTheDocument();
		});

		it('clears the override once toggling lands back on what the heuristic already says', async () => {
			const app = group({ is_system: false });
			const p = props({
				listing: listing({ groups: [app] }),
				systemOverrides: { [app.key]: true },
				showSystem: true
			});
			render(ProcessList, p);

			await openMore('Claude');
			await fireEvent.click(screen.getByRole('menuitem', { name: /move claude to the main applications list/i }));

			expect(p.onToggleSystemOverride).toHaveBeenCalledWith(app.key, null);
		});
	});

	it('warns when terminating will need authentication', async () => {
		render(
			ProcessList,
			props({
				listing: listing({ groups: [group({ processes: [process(200, 'daemon', { uid: 0 })] })] })
			})
		);

		await fireEvent.click(screen.getByRole('button', { name: 'Quit' }));

		expect(screen.getByRole('dialog')).toHaveTextContent(/authenticate/i);
	});

	describe('CPU', () => {
		it('shows a dash rather than 0% before a baseline exists', async () => {
			// "0%" would claim the application is idle when it simply has not been measured.
			render(
				ProcessList,
				props({
					listing: listing({
						has_cpu_baseline: false,
						groups: [group({ cpu_percent: null })]
					})
				})
			);

			expect(screen.getAllByText('—').length).toBeGreaterThan(0);

			// Phase 61C: the explanation is a note at the foot of the table, shown whenever a dash is.
			const notes = screen.getByRole('complementary', { name: 'Notes' });
			expect(notes).toHaveTextContent(/only be measured as a change between two readings/i);
		});

		it('shows a percentage once measured', () => {
			render(ProcessList, props({ listing: listing({ groups: [group({ cpu_percent: 4.5 })] }) }));

			expect(screen.getByText('4.5%')).toBeInTheDocument();
		});
	});

	describe('sorting', () => {
		it('asks the parent to sort when a column header is clicked', async () => {
			const p = props();
			render(ProcessList, p);

			await fireEvent.click(screen.getByRole('button', { name: /^CPU/ }));

			expect(p.onSort).toHaveBeenCalledWith('cpu');
		});

		it('orders by the chosen column', () => {
			const light = group({ key: 'a', name: 'Light', memory_kilobytes: 1000 });
			const heavy = group({ key: 'b', name: 'Heavy', memory_kilobytes: 900_000 });

			render(
				ProcessList,
				props({
					listing: listing({ groups: [light, heavy] }),
					sortColumn: 'memory',
					sortDescending: true
				})
			);

			expect(renderedNames()).toEqual(['Heavy', 'Light']);
		});

		it('reverses when asked', () => {
			const light = group({ key: 'a', name: 'Light', memory_kilobytes: 1000 });
			const heavy = group({ key: 'b', name: 'Heavy', memory_kilobytes: 900_000 });

			render(
				ProcessList,
				props({
					listing: listing({ groups: [light, heavy] }),
					sortColumn: 'memory',
					sortDescending: false
				})
			);

			expect(renderedNames()).toEqual(['Light', 'Heavy']);
		});

		it('orders equal rows deterministically', () => {
			// Auto-refresh must not make tied rows swap places under the pointer while
			// someone is aiming at a Quit button.
			const first = group({ key: 'aaa', name: 'Same A', memory_kilobytes: 5000 });
			const second = group({ key: 'bbb', name: 'Same B', memory_kilobytes: 5000 });

			const forwards = render(
				ProcessList,
				props({ listing: listing({ groups: [first, second] }) })
			);
			const order = renderedNames();
			forwards.unmount();

			render(ProcessList, props({ listing: listing({ groups: [second, first] }) }));

			expect(renderedNames()).toEqual(order);
		});

		it('sorts by when an application started', () => {
			const older = group({ key: 'a', name: 'Older', started_ticks: 1000 });
			const newer = group({ key: 'b', name: 'Newer', started_ticks: 90_000 });

			render(
				ProcessList,
				props({
					listing: listing({ groups: [older, newer] }),
					sortColumn: 'started',
					sortDescending: true
				})
			);

			expect(renderedNames()).toEqual(['Newer', 'Older']);
		});
	});

	describe('search', () => {
		it('filters by application name', () => {
			const claude = group({ key: 'a', name: 'Claude' });
			const firefox = group({ key: 'b', name: 'Firefox' });

			render(
				ProcessList,
				props({ listing: listing({ groups: [claude, firefox] }), search: 'fire' })
			);

			expect(renderedNames()).toEqual(['Firefox']);
		});

		it('finds an application by the PID of one of its processes', () => {
			// Turning a pid copied from a terminal into an application is the lookup that
			// makes this screen worth opening.
			const claude = group({ key: 'a', name: 'Claude' });
			const other = group({
				key: 'b',
				name: 'Other',
				processes: [process(7777, 'main')]
			});

			render(
				ProcessList,
				props({ listing: listing({ groups: [claude, other] }), search: '7777' })
			);

			expect(renderedNames()).toEqual(['Other']);
		});

		it('finds an application by executable path', () => {
			const claude = group({ key: 'a', name: 'Claude' });
			const other = group({
				key: 'b',
				name: 'Other',
				processes: [process(300, 'main', { exe: '/opt/vendor/thing' })]
			});

			render(
				ProcessList,
				props({ listing: listing({ groups: [claude, other] }), search: 'vendor' })
			);

			expect(renderedNames()).toEqual(['Other']);
		});

		it('says so when nothing matches, instead of looking broken', () => {
			render(ProcessList, props({ search: 'nothing-matches-this' }));

			expect(screen.getByText(/nothing matches/i)).toBeInTheDocument();
		});
	});
});
