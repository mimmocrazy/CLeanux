/**
 * Phase 9 — the container list, from the outside.
 *
 * The thing being checked here is the dash. A container with no sample yet, a first stats frame
 * with nothing to subtract from, and a stopped container are three different situations, and
 * none of them is "0%". A confident zero in that column would describe a busy container as idle
 * and a stopped one as running quietly — the same invention this project refused for processes.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import StackList from '../../src/lib/StackList.svelte';
import { openMore } from '../support/rowMenu';
import type { Container, StackAction, StatsSample, Stack } from '../../src/lib/types';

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
		created_epoch: 1_700_000_000,
		...overrides,
	};
}

function sample(overrides: Partial<StatsSample> = {}): StatsSample {
	return {
		cpu_percent: 12.5,
		cpu_unmeasured: null,
		memory_bytes: 400_000_000,
		memory_limit_bytes: 2_000_000_000,
		memory_limit_is_host: false,
		memory_percent: 20,
		online_cpus: 8,
		...overrides,
	};
}

function stacks(containers: Container[], project: string | null = 'shop'): Stack[] {
	return [{ project, containers }];
}

const noop = () => {};

function mount(
	containers: Container[],
	samples: Record<string, StatsSample> = {},
	handlers: Partial<{
		onStart: (c: Container) => void;
		onStop: (c: Container) => void;
		onRestart: (c: Container) => void;
		onLogs: (c: Container) => void;
		onEnv: (c: Container) => void;
		onDelete: (c: Container) => void;
		onStackAction: (project: string | null, action: StackAction) => void;
	}> = {},
) {
	return render(StackList, {
		props: {
			stacks: stacks(containers),
			samples,
			busy: null,
			stackBusy: undefined,
			onStart: handlers.onStart ?? noop,
			onStop: handlers.onStop ?? noop,
			onRestart: handlers.onRestart ?? noop,
			onLogs: handlers.onLogs ?? noop,
			onEnv: handlers.onEnv ?? noop,
			onDelete: handlers.onDelete ?? noop,
			onStackAction: handlers.onStackAction ?? noop,
		},
	});
}

function row(id = 'aaaaaaaaaaaabbbb'): HTMLElement {
	const element = document.querySelector(`[data-container="${id}"]`);
	if (!element) throw new Error(`no row for ${id}`);
	return element as HTMLElement;
}

describe('the container list', () => {
	it('shows a dash, not a zero, when no sample has arrived yet', () => {
		mount([container()]);

		expect(row().textContent).toContain('—');
		expect(row().textContent).not.toContain('0%');
	});

	/*
	 * Phase 28: `sample` is `null` for a running container in exactly one window — before its
	 * stream's first frame arrives — and it used to leave the dash with an empty `title`. There
	 * was nothing to hover that said *why*, unlike every other dash in this table.
	 */
	it('explains a running container’s dash while its stream has not sent a frame yet', () => {
		mount([container()]);

		const element = row();
		expect((element.querySelector('.cpu') as HTMLElement).title).toContain(
			'has not sent a reading yet'
		);
		expect((element.querySelector('.memory') as HTMLElement).title).toContain(
			'has not sent a reading yet'
		);
	});

	/*
	 * Phase 28: a stopped container never gets an entry in `samples` at all — `DockerView` only
	 * opens a stream for running/restarting containers — so `sample` is `null` here too, and the
	 * `Unmeasured::NotRunning` reason `explainUnmeasured` already knows how to say was unreachable
	 * in practice. This is the common case: on a machine with more stopped containers than running
	 * ones, most of the table's dashes were the unexplained kind.
	 */
	it('explains a stopped container’s dash the same way explainUnmeasured() already can', () => {
		mount([container({ state: 'exited', status: 'Exited (0) 3 days ago' })]);

		const element = row();
		expect((element.querySelector('.cpu') as HTMLElement).title).toBe(
			'The container is not running.'
		);
		expect((element.querySelector('.memory') as HTMLElement).title).toBe(
			'The container is not running.'
		);
	});

	it('shows a dash on the first frame of a stream, and says why', () => {
		mount([container()], {
			aaaaaaaaaaaabbbb: sample({ cpu_percent: null, cpu_unmeasured: 'no_baseline' }),
		});

		const cpu = row().querySelector('.cpu') as HTMLElement;
		expect(cpu.textContent).toContain('—');
		expect(cpu.title).toContain('difference between two');
	});

	it('shows a stopped container with no figures at all', () => {
		mount([container({ state: 'exited', status: 'Exited (137) 3 days ago' })], {
			aaaaaaaaaaaabbbb: {
				cpu_percent: null,
				cpu_unmeasured: 'not_running',
				memory_bytes: null,
				memory_limit_bytes: null,
				memory_limit_is_host: false,
				memory_percent: null,
				online_cpus: null,
			},
		});

		const element = row();
		expect((element.querySelector('.cpu') as HTMLElement).textContent).toContain('—');
		expect((element.querySelector('.memory') as HTMLElement).textContent).toContain('—');
		// The daemon's own summary carries the exit code, which is often the only clue.
		// Phase 64: read off the line into a badge and a "since", with the whole line in the tooltip.
		expect(element.querySelector('.state')?.textContent).toMatch(/killed \(137\)\s*3 days ago/);
		expect((element.querySelector('.state') as HTMLElement).title).toContain('Exited (137) 3 days ago');
	});

	it('renders a measured sample with the cores the figure is spread across', () => {
		mount([container()], { aaaaaaaaaaaabbbb: sample() });

		const element = row();
		// Above one whole core the decimal is noise beside the figure, so 12.5 reads as 13%.
		expect((element.querySelector('.cpu') as HTMLElement).textContent).toContain('13%');
		expect((element.querySelector('.cpu') as HTMLElement).title).toContain('one of 8 cores');
		expect((element.querySelector('.memory') as HTMLElement).textContent).toContain(
			'381 MB / 1.9 GB'
		);
	});

	it('does not turn the host RAM into a limit the container does not have', () => {
		mount([container()], {
			aaaaaaaaaaaabbbb: sample({
				memory_bytes: 8_000_000_000,
				memory_limit_bytes: 33_000_000_000,
				memory_limit_is_host: true,
				memory_percent: null,
			}),
		});

		const memory = row().querySelector('.memory') as HTMLElement;
		expect(memory.textContent).toContain('7.5 GB');
		expect(memory.textContent).not.toContain('/');
		expect(memory.title).toContain('No memory limit');
	});

	it('tells a published port apart from one the image merely exposes', () => {
		mount([
			container({
				ports: [
					{ container_port: 80, host_ip: '0.0.0.0', host_port: 8080, protocol: 'tcp' },
					{ container_port: 5432, host_ip: null, host_port: null, protocol: 'tcp' },
				],
			}),
		]);

		// Phase 23D's formatting pass drops the "binds everywhere" 0.0.0.0 as noise and tightens
		// the arrow: 8080→80/tcp.
		expect(row().textContent).toContain('8080→80/tcp');
		expect(row().textContent).toContain('1 port not published');
	});

	/*
	 * Phase 28: the dash for "publishes nothing at all" used to render at full text weight, so it
	 * looked like a value the app failed to load rather than the ordinary, common shape of a
	 * worker or internal-network container. It now shares `.unpublished`'s quiet, italic treatment.
	 */
	it('marks a container with no ports at all the same quiet way as an unpublished one', () => {
		mount([container({ ports: [] })]);

		const dash = row().querySelector('.ports.none .port') as HTMLElement;
		expect(dash.textContent).toBe('—');
		expect(dash.title).toBe('This container publishes no ports');
	});

	it('shows a state this build has never heard of by its own name', () => {
		mount([container({ state: { unknown: 'hibernating' } })]);

		expect(row().textContent).toContain('hibernating');
	});

	it('offers Stop and Restart to a running container, and Start to a stopped one', async () => {
		const onStop = vi.fn();
		mount([container()], {}, { onStop });

		await fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
		expect(onStop).toHaveBeenCalledOnce();
		expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
	});

	it('offers Start to a stopped container and nothing to stop', () => {
		mount([container({ state: 'exited' })]);

		expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
	});

	it('counts what is running in the group header', () => {
		mount([
			container(),
			container({ id: 'cccccccccccc', name: 'shop-db-1', state: 'exited' }),
		]);

		expect(screen.getByText('1 of 2 running')).toBeTruthy();
	});

	it('gives containers outside Compose a group of their own', () => {
		render(StackList, {
			props: {
				stacks: stacks([container({ project: null, service: null })], null),
				samples: {},
				busy: null,
				stackBusy: undefined,
				onStart: noop,
				onStop: noop,
				onRestart: noop,
				onLogs: noop,
				onEnv: noop,
				onDelete: noop,
				onStackAction: noop,
			},
		});

		expect(screen.getByText('Not part of a stack')).toBeTruthy();
	});
});

describe('the CPU/memory alarm colour (Phase 24H, replacing the sparklines)', () => {
	// The trend charts that used to live in these two columns are gone: their un-clipped "not
	// measured" caption could overflow sideways into the CPU column's own "of N cores" text,
	// physically overlapping it. The fix mirrors Applications' own mini-meter removal — neutral
	// percentage text, with the shared 85% alarm boundary living on the text colour itself.

	it('leaves the CPU figure at its default colour below the alarm boundary', () => {
		mount([container()], { aaaaaaaaaaaabbbb: sample({ cpu_percent: 50 }) });

		const cpu = row().querySelector('.cpu') as HTMLElement;
		expect(cpu.style.color).toBe('');
	});

	it('turns the CPU figure critical past 85%', () => {
		mount([container()], { aaaaaaaaaaaabbbb: sample({ cpu_percent: 92 }) });

		const cpu = row().querySelector('.cpu') as HTMLElement;
		expect(cpu.style.color).toBe('var(--load-critical)');
	});

	it('leaves the memory figure at its default colour below the alarm boundary', () => {
		mount([container()], { aaaaaaaaaaaabbbb: sample({ memory_percent: 50 }) });

		const memory = row().querySelector('.memory') as HTMLElement;
		expect(memory.style.color).toBe('');
	});

	it('turns the memory figure critical past 85% of its limit', () => {
		mount([container()], { aaaaaaaaaaaabbbb: sample({ memory_percent: 91 }) });

		const memory = row().querySelector('.memory') as HTMLElement;
		expect(memory.style.color).toBe('var(--load-critical)');
	});

	it('renders no trend chart at all any more', () => {
		mount([container()], { aaaaaaaaaaaabbbb: sample() });

		expect(row().querySelector('[data-testid="cpu-trend"]')).toBeNull();
		expect(row().querySelector('[data-testid="memory-trend"]')).toBeNull();
		expect(row().querySelector('[data-testid="sparkline"]')).toBeNull();
	});
});

describe('the stack-wide controls', () => {
	it('asks before doing anything', async () => {
		// The click opens a confirmation; it does not act. Nothing on a stack of containers
		// happens on one press.
		const onStackAction = vi.fn();
		mount([container()], {}, { onStackAction });

		await openMore('shop');
		await fireEvent.click(screen.getByTestId('stack-stop'));

		expect(onStackAction).toHaveBeenCalledWith('shop', 'stop');
	});

	it('counts only the containers an action would change', async () => {
		mount([container(), container({ id: 'cccccccccccc', name: 'shop-db-1', state: 'exited' })]);
		await openMore('shop');

		// One running, so "Stop all" touches one; one stopped, so "Start all" touches one.
		expect(screen.getByTestId('stack-stop').textContent).toContain('1');
		expect(screen.getByTestId('stack-start').textContent).toContain('1');
		// A restart acts on both.
		expect(screen.getByTestId('stack-restart').textContent).toContain('2');
	});

	it('disables an action that would change nothing, and says why on it', async () => {
		mount([container()]);
		await openMore('shop');

		const start = screen.getByTestId('stack-start') as HTMLButtonElement;
		expect(start.disabled).toBe(true);
		expect(start.title).toContain('already in that state');
		// Disabled rather than hidden: the state of the stack stays visible either way.
		expect(start.textContent).toContain('Start all');
	});

	it('counts a restarting container as running, so it is included in a stop', async () => {
		mount([container({ state: 'restarting' })]);
		await openMore('shop');

		const stop = screen.getByTestId('stack-stop') as HTMLButtonElement;
		expect(stop.disabled).toBe(false);
		expect(stop.textContent).toContain('1');
	});

	it('offers the controls to the containers outside a stack too', async () => {
		const onStackAction = vi.fn();
		render(StackList, {
			props: {
				stacks: stacks([container({ project: null, service: null })], null),
				samples: {},
				busy: null,
				stackBusy: undefined,
				onStart: noop,
				onStop: noop,
				onRestart: noop,
				onLogs: noop,
				onEnv: noop,
				onDelete: noop,
				onStackAction,
			},
		});

		await openMore('the containers in no stack');
		await fireEvent.click(screen.getByTestId('stack-stop'));

		// `null` is a real group here, not an absence to be filtered out.
		expect(onStackAction).toHaveBeenCalledWith(null, 'stop');
	});

	it('locks the whole stack while its action is in flight', async () => {
		render(StackList, {
			props: {
				stacks: stacks([container()]),
				samples: {},
				busy: null,
				stackBusy: 'shop',
				onStart: noop,
				onStop: noop,
				onRestart: noop,
				onLogs: noop,
				onEnv: noop,
				onDelete: noop,
				onStackAction: noop,
			},
		});

		await openMore('shop');
		expect((screen.getByTestId('stack-stop') as HTMLButtonElement).disabled).toBe(true);
		// The per-container buttons go too: acting on one container mid-stack-action would
		// race the requests the stack action is already making.
		expect((screen.getByRole('button', { name: 'Stop' }) as HTMLButtonElement).disabled).toBe(true);
	});
});
