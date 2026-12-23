/**
 * Phase 61D.3 — Home's "Right now": four instruments with one anatomy.
 *
 * Each one says what is measured and on what hardware, the reading, a chart of the readings
 * held, what the reading is made of, and six supporting facts (Phase 64: one list, no card). The product truths carried
 * over from the cards they replace are asserted here too: a chart's span comes from the samples
 * it holds and the interval, "Readings" counts polls that returned a rate, nothing unknown is
 * printed as zero, and the CPU chart waits for a second reading.
 *
 * `vitalsRefresh` is a module singleton, so its fields are reset directly before each test (the
 * same as `tests/phase-42/poll-vitals-generation.test.ts`). HomeView polls once on mount, so a
 * history seeded before rendering is one sample longer by the time it is asserted.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { vitalsRefresh } from '../../src/lib/stores/vitalsRefresh.svelte';
import type { Filesystem, SystemVitals } from '../../src/lib/types';
import { card, figureFor, memoryParts, text } from './homeQueries';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

function vitalsSample(overrides: Partial<SystemVitals> = {}): SystemVitals {
	return {
		summary: {
			memory_total_kilobytes: 16_000_000,
			memory_available_kilobytes: 10_000_000,
			swap_total_kilobytes: 2_000_000,
			swap_used_kilobytes: 500_000,
			memory_cached_kilobytes: 4_000_000,
			memory_free_kilobytes: 2_000_000,
			load_average: [0.5, 0.4, 0.3],
			core_count: 4,
			nr_threads: 320
		},
		cpu_overall_percent: 42,
		cpu_per_core_percent: [10, 15, 8, 20],
		temperature: { label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null },
		temperatures: [{ label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null }],
		network: { down_bytes_per_second: 2048, up_bytes_per_second: 1536, interval_seconds: 1 },
		disk_io: { read_bytes_per_second: 4096, write_bytes_per_second: 512, interval_seconds: 1 },
		cpu_frequency_ghz: 2.4,
		cpu_model_name: 'Test CPU',
		task_summary: { process_count: 180, top_by_memory: null },
		network_interface: null,
		has_baseline: true,
		...overrides
	};
}

function filesystem(overrides: Partial<Filesystem> = {}): Filesystem {
	return {
		source: '/dev/nvme0n1p2',
		mount_point: '/',
		fs_type: 'ext4',
		capacity: { total_bytes: 500_000_000_000, used_bytes: 300_000_000_000, available_bytes: 200_000_000_000 },
		medium_label: 'NVMe SSD',
		...overrides
	};
}

function respond(vitals: SystemVitals = vitalsSample()) {
	invoke.mockImplementation((command: string) => {
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(vitals);
			case 'list_filesystems':
				return Promise.resolve([filesystem()]);
			default:
				return Promise.resolve(null);
		}
	});
}

/** Renders Home and waits for the mount-time poll to land. */
async function renderHome(props: Record<string, unknown> = {}) {
	const view = render(HomeView, { props });
	await waitFor(() => expect(vitalsRefresh.vitals).not.toBeNull());
	await waitFor(() => expect(card(view.container, 'disk')?.querySelector('.reading')).not.toBeNull());
	return view;
}

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	respond();
	vitalsRefresh.vitals = null;
	vitalsRefresh.vitalsError = null;
	vitalsRefresh.lastPolledAt = null;
	vitalsRefresh.cpuHistory = [];
	vitalsRefresh.memHistory = [];
	vitalsRefresh.netDownHistory = [];
	vitalsRefresh.netUpHistory = [];
	vitalsRefresh.diskReadHistory = [];
	vitalsRefresh.diskWriteHistory = [];
	vitalsRefresh.networkDownTotal = 0;
	vitalsRefresh.networkUpTotal = 0;
	vitalsRefresh.networkDownPeak = 0;
});

describe('four cards, one anatomy', () => {
	const METRICS = ['cpu', 'memory', 'disk', 'network'];

	it('draws each instrument as its own card', async () => {
		const { container } = await renderHome();
		const cards = container.querySelectorAll('.instruments > article.instrument');
		expect(Array.from(cards).map((el) => (el as HTMLElement).dataset.metric)).toEqual(METRICS);
	});

	it.each(METRICS)('gives the %s card a head, a reading, a plot and its facts', async (metric) => {
		const { container } = await renderHome();
		const el = card(container, metric)!;
		for (const part of ['.inst-head .inst-title', '.reading', '.plot', 'dl.facts']) {
			expect(el.querySelector(part), `${metric} ${part}`).not.toBeNull();
		}
		expect(el.querySelectorAll('dl.facts > div')).toHaveLength(6);
	});
});

describe('the CPU card', () => {
	it('draws one column per core, and names the busiest', async () => {
		const { container } = await renderHome();
		const cores = card(container, 'cpu')!.querySelector('[data-testid="cores"]')!;
		expect(cores.querySelectorAll('.core')).toHaveLength(4);
		expect(cores.classList.contains('two-rows')).toBe(false);
		expect(figureFor(container, 'cpu', '4 Cores')).toBe('busiest 20%');
	});

	it('folds a machine with more than 24 cores onto two rows', async () => {
		const perCore = Array.from({ length: 32 }, (_, i) => i);
		respond(vitalsSample({ cpu_per_core_percent: perCore, summary: { ...vitalsSample().summary, core_count: 32 } }));
		const { container } = await renderHome();

		const cores = card(container, 'cpu')!.querySelector('[data-testid="cores"]') as HTMLElement;
		expect(cores.querySelectorAll('.core')).toHaveLength(32);
		expect(cores.classList.contains('two-rows')).toBe(true);
		expect(cores.getAttribute('style')).toMatch(/--cols:\s*16/);
	});

	it('draws a core the kernel gave no figure for as an outline, not as idle', async () => {
		respond(vitalsSample({ cpu_per_core_percent: [10, null as unknown as number, 30, 40] }));
		const { container } = await renderHome();
		const cores = card(container, 'cpu')!.querySelectorAll('.core');
		expect(cores[1].classList.contains('unknown')).toBe(true);
		expect(cores[1].querySelector('i')).toBeNull();
	});

	it('waits for a second reading before drawing the chart', async () => {
		respond(vitalsSample({ has_baseline: false, cpu_overall_percent: null }));
		const { container } = await renderHome();
		const plot = card(container, 'cpu')!.querySelector('.plot')!;
		expect(text(plot.querySelector('.measuring'))).toBe('Measuring… CPU usage needs a second reading');
		expect(plot.querySelector('svg')).toBeNull();
	});
});

describe('the chart’s time label', () => {
	it('spans the readings held at the interval they were taken at', async () => {
		vitalsRefresh.cpuHistory = Array.from({ length: 11 }, () => 30);
		const { container } = await renderHome({ pollMs: 5000 });
		await waitFor(() => expect(vitalsRefresh.cpuHistory).toHaveLength(12));

		const plot = card(container, 'cpu')!.querySelector('.plot')!;
		expect(text(plot.querySelector('.foot span:first-child'))).toBe('55 s ago');
		expect(text(plot.querySelector('.foot span:last-child'))).toBe('now');
	});

	it('follows the interval rather than assuming one', async () => {
		vitalsRefresh.cpuHistory = Array.from({ length: 11 }, () => 30);
		const { container } = await renderHome({ pollMs: 2000 });
		await waitFor(() => expect(vitalsRefresh.cpuHistory).toHaveLength(12));
		expect(text(card(container, 'cpu')!.querySelector('.plot .foot span:first-child'))).toBe('22 s ago');
	});

	it('counts readings, and stops calling the right edge "now", while paused', async () => {
		vitalsRefresh.cpuHistory = Array.from({ length: 11 }, () => 30);
		const { container } = await renderHome({ pollMs: 0 });
		await waitFor(() => expect(vitalsRefresh.cpuHistory).toHaveLength(12));

		const plot = card(container, 'cpu')!.querySelector('.plot')!;
		expect(text(plot.querySelector('.foot span:first-child'))).toBe('12 readings ago');
		expect(text(plot.querySelector('.foot span:last-child'))).toBe('last reading');
		expect(figureFor(container, 'network', 'Interval')).toBe('Paused');
	});
});

describe('the Memory card', () => {
	it('splits memory into in use, cache freed on demand (available − free), and free', async () => {
		const { container } = await renderHome();
		// 16 000 000 kB total, 10 000 000 available, 2 000 000 free.
		expect(memoryParts(container)).toEqual({ 'In use': '5.7 GB 38%', Cache: '7.6 GB', Free: '1.9 GB' });
		expect(screen.getByRole('button', { name: 'Drop cache…' })).toHaveAttribute('title', 'The kernel frees this on demand');
	});

	it('draws the bar against the total, so its segments add up to the whole', async () => {
		const { container } = await renderHome();
		const bar = card(container, 'memory')!.querySelector('[data-testid="memory-composition"]')!;
		const widths = Array.from(bar.querySelectorAll('i')).map((i) => parseFloat((i as HTMLElement).style.width));
		expect(widths).toEqual([37.5, 50]);
		// The free share is the bar's empty remainder.
		expect(100 - widths[0] - widths[1]).toBe(12.5);
	});

	it('opens the Drop cache confirmation without leaving Home', async () => {
		const onNavigate = vi.fn();
		const { container } = await renderHome({ onNavigate });

		await fireEvent.click(within(card(container, 'memory')!).getByRole('button', { name: 'Drop cache…' }));
		expect(screen.getByRole('heading', { name: 'Clear the RAM page cache?' })).toBeInTheDocument();
		expect(onNavigate).not.toHaveBeenCalled();
	});
});

describe('each card is one click target', () => {
	it.each([
		['cpu', 'applications'],
		['memory', 'applications'],
		['disk', 'disk'],
		['network', 'ports']
	])('the %s card opens %s', async (metric, tab) => {
		const onNavigate = vi.fn();
		const { container } = await renderHome({ onNavigate });
		await fireEvent.click(card(container, metric)!.querySelector('.cell-link')!);
		expect(onNavigate).toHaveBeenCalledWith(tab);
	});
});

describe('the mirror charts', () => {
	it('give the Disk card read above and write below', async () => {
		vitalsRefresh.diskReadHistory = [1000, 2000];
		vitalsRefresh.diskWriteHistory = [100, 200];
		const { container } = await renderHome();
		await waitFor(() => expect(vitalsRefresh.diskReadHistory).toHaveLength(3));

		const chart = card(container, 'disk')!.querySelector('[data-testid="mirror-chart"]')!;
		// Phase 64: the two shapes are named by the keys of the facts under them, not on the plot.
		expect(figureFor(container, 'disk', 'Reading')).toBe('4.0 kB/s');
		expect(figureFor(container, 'disk', 'Writing')).toBe('0 B/s');
		expect(chart.querySelector('path.line:not(.quiet)')).not.toBeNull();
		expect(chart.querySelector('path.line.quiet')).not.toBeNull();
	});

	it('give the Network card download above and upload below', async () => {
		vitalsRefresh.netDownHistory = [1000, 2000];
		vitalsRefresh.netUpHistory = [100, 200];
		const { container } = await renderHome();
		await waitFor(() => expect(vitalsRefresh.netDownHistory).toHaveLength(3));

		const chart = card(container, 'network')!.querySelector('[data-testid="mirror-chart"]')!;
		expect(card(container, 'network')!.querySelector('.unit')).toHaveTextContent('down');
		expect(figureFor(container, 'network', 'Upload')).toBe('1.5 kB/s');
		expect(chart.querySelector('path.line:not(.quiet)')).not.toBeNull();
		expect(chart.querySelector('path.line.quiet')).not.toBeNull();
	});
});

describe('nothing unknown is printed as a number', () => {
	it('counts only the polls that returned a rate as Readings', async () => {
		vitalsRefresh.netDownHistory = [null, 100, null, 200];
		vitalsRefresh.netUpHistory = [null, 10, null, 20];
		const { container } = await renderHome();
		await waitFor(() => expect(vitalsRefresh.netDownHistory).toHaveLength(5));
		expect(figureFor(container, 'network', 'Readings')).toBe('3 of 5');
	});

	it('prints — for every figure the machine did not give', async () => {
		respond(
			vitalsSample({
				cpu_frequency_ghz: null,
				temperature: null,
				temperatures: [],
				network: null,
				disk_io: null,
				summary: { ...vitalsSample().summary, load_average: null as unknown as [number, number, number] }
			})
		);
		const { container } = await renderHome();

		expect(figureFor(container, 'cpu', 'Speed')).toBe('—');
		expect(figureFor(container, 'cpu', 'Package')).toBe('—');
		expect(figureFor(container, 'cpu', 'Load average')).toBe('— — —');
		expect(figureFor(container, 'disk', 'Reading')).toBe('—');
		expect(figureFor(container, 'disk', 'Writing')).toBe('—');
		expect(figureFor(container, 'network', 'Upload')).toBe('—');
		expect(figureFor(container, 'network', 'Peak down')).toBe('—');
		expect(figureFor(container, 'memory', 'Biggest app')).toBe('—');
		expect(figureFor(container, 'network', 'Readings')).toBe('0 of 1');
	});
});
