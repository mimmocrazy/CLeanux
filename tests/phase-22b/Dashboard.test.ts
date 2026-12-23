/**
 * Phase 22B — the Home dashboard says more, more slowly.
 *
 * Four changes, and each one has a way of going wrong that this file exists to catch.
 *
 * **The refresh control.** The poll interval was a constant; it is now a stored preference and a
 * control in the page header. The failure mode is a timer that does not follow it — two timers
 * after a change, or none after a pause — so the tests here count `invoke` calls over real time
 * rather than asserting on the markup of the buttons.
 *
 * **Pause.** A dashboard that stops updating without saying so is lying quietly: the figures
 * still look current. Pause has to leave the last reading *and* the time it was taken, which is
 * asserted as text, not as a class.
 *
 * **Per-core detail and the thermal row.** Both draw from data that may be absent — a VM has no
 * thermal driver, and the first poll has no per-core baseline — and the rule in both cases is
 * that absent renders as nothing, never as a zero.
 *
 * **The two throughput charts.** A rate is a number that means nothing without the one before
 * it. The charts carry `null` for a poll that measured nothing, so a gap stays a gap; and both
 * directions of one stream are drawn against a single ceiling, because two charts scaled
 * separately would draw a trickle and a torrent the same height.
 *
 * CSS assertions read the component's own source from disk. jsdom resolves no custom properties,
 * so "the pillar icon takes the metric hue" is true of the stylesheet or it is not true at all.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import RefreshInterval from '../../src/lib/RefreshInterval.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { vitalsRefresh } from '../../src/lib/stores/vitalsRefresh.svelte';
import type { Filesystem, SystemVitals } from '../../src/lib/types';
import { figureFor, hardware } from '../phase-61d3/homeQueries';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const TOKENS = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');
const SOURCE = readFileSync(join(process.cwd(), 'src/lib/HomeView.svelte'), 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

const VITALS: SystemVitals = {
	summary: {
		memory_total_kilobytes: 16_000_000,
		memory_available_kilobytes: 10_000_000,
		swap_total_kilobytes: 2_000_000,
		swap_used_kilobytes: 100_000,
		memory_cached_kilobytes: 4_000_000,
		memory_free_kilobytes: 2_000_000,
		load_average: [0.5, 0.4, 0.3],
		core_count: 4,
		nr_threads: 320
	},
	cpu_overall_percent: 42,
	cpu_per_core_percent: [10, 15, 8, 20],
	temperature: { label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null },
	temperatures: [
		{ label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null },
		{ label: 'nvme', celsius: 38.4, ceiling_millicelsius: null },
		{ label: 'BAT0', celsius: 31.2, ceiling_millicelsius: null }
	],
	network: { down_bytes_per_second: 2048, up_bytes_per_second: 1536, interval_seconds: 1.5 },
	disk_io: { read_bytes_per_second: 4096, write_bytes_per_second: 1024, interval_seconds: 1.5 },
	cpu_frequency_ghz: 2.4,
	cpu_model_name: 'Test CPU',
	task_summary: { process_count: 180, top_by_memory: null },
	network_interface: null,
	has_baseline: true
};

const FILESYSTEM: Filesystem = {
	source: '/dev/nvme0n1p2',
	mount_point: '/',
	fs_type: 'ext4',
	capacity: {
		total_bytes: 500_000_000_000,
		used_bytes: 300_000_000_000,
		available_bytes: 200_000_000_000
	},
	medium_label: 'NVMe SSD'
};

function respond(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return typeof value === 'function' ? (value as () => unknown)() : Promise.resolve(value);
		}
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(VITALS);
			case 'list_filesystems':
				return Promise.resolve([FILESYSTEM]);
			default:
				return Promise.resolve(null);
		}
	});
}

/** How many times the dashboard has asked the backend for vitals. */
function polls(): number {
	return invoke.mock.calls.filter(([command]) => command === 'system_vitals').length;
}

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	respond();
	// `vitalsRefresh` (Phase 43) is a module singleton, shared across every `HomeView` mount in
	// this file — reset its state so each test starts from the same clean slate a fresh launch
	// would, instead of carrying over an earlier test's accumulated totals/history/peak.
	vitalsRefresh.vitals = null;
	vitalsRefresh.vitalsError = null;
	vitalsRefresh.lastPolledAt = null;
	vitalsRefresh.cpuHistory = [];
	vitalsRefresh.netDownHistory = [];
	vitalsRefresh.netUpHistory = [];
	vitalsRefresh.networkDownTotal = 0;
	vitalsRefresh.networkUpTotal = 0;
	vitalsRefresh.networkDownPeak = 0;
});

describe('the refresh interval', () => {
	it('polls once on mount and then at the interval it was given', async () => {
		render(HomeView, { props: { pollMs: 60 } });

		await waitFor(() => expect(polls()).toBe(1));
		await waitFor(() => expect(polls()).toBeGreaterThanOrEqual(3), { timeout: 2000 });
	});

	it('re-arms at the new period when the interval changes', async () => {
		// The failure this catches is an effect that adds a timer without clearing the old one:
		// the poll count would keep rising at the *sum* of the two rates, and nothing on screen
		// would say so.
		const view = render(HomeView, { props: { pollMs: 5000 } });
		await waitFor(() => expect(polls()).toBe(1));

		await view.rerender({ pollMs: 60 });
		await waitFor(() => expect(polls()).toBeGreaterThanOrEqual(3), { timeout: 2000 });
	});

	it('stops polling when paused, and does not resume on its own', async () => {
		const view = render(HomeView, { props: { pollMs: 60 } });
		await waitFor(() => expect(polls()).toBeGreaterThanOrEqual(2), { timeout: 2000 });

		await view.rerender({ pollMs: 0 });
		const frozen = polls();

		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(polls()).toBe(frozen);
	});

	it('takes one reading even when it opens paused', async () => {
		// Arriving at a screen of dashes and having to un-pause to see anything would make the
		// stored preference feel like a fault rather than a setting.
		render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() => expect(polls()).toBe(1));
		expect(await screen.findByText('42%')).toBeInTheDocument();
	});

	it('keeps the last reading on screen while paused, and says when it was taken', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await waitFor(() => expect(polls()).toBe(1));

		// The figure is still there — pause freezes the dashboard, it does not blank it.
		expect(container.querySelector('article[data-metric=cpu] .reading-value')?.textContent).toBe('42%');

		const state = await screen.findByRole('status');
		expect(state.textContent).toMatch(/Paused/);
		// A time, not just the word "paused": a frozen figure with no timestamp is worse than
		// no figure, because it looks current.
		expect(state.textContent).toMatch(/\d{1,2}:\d{2}/);
	});

	it('says nothing about polling while it is polling', async () => {
		render(HomeView, { props: { pollMs: 60 } });
		await waitFor(() => expect(polls()).toBe(1));

		expect(screen.queryByRole('status')).toBeNull();
	});

	// Phase 31E folded the standalone Pause button into the interval control as its own "Off";
	// Phase 61B turned the four pills into a quiet select (the lit Off pill was the loudest thing
	// on a paused Home). The behaviour pinned here survives both: four intervals, Off is 0.
	it('offers Off, 2 s, 5 s and 10 s, and names the one in force', async () => {
		const chosen: number[] = [];
		render(RefreshInterval, {
			props: { milliseconds: 2000, onChange: (ms: number) => chosen.push(ms) }
		});

		const trigger = screen.getByRole('combobox', { name: 'Automatic refresh' });
		expect(trigger).toHaveTextContent('2 s');

		await fireEvent.click(trigger);
		expect(screen.getAllByRole('option').map((o) => o.textContent?.trim())).toEqual(['Off', '2 s', '5 s', '10 s']);
		await fireEvent.click(screen.getByRole('option', { name: 'Off' }));
		await fireEvent.click(trigger);
		await fireEvent.click(screen.getByRole('option', { name: '10 s' }));

		// Off reports 0 rather than some very large interval: the two are different states, and
		// the backend stores 0 as "paused" without clamping it up to the minimum.
		expect(chosen).toEqual([0, 10000]);
	});
});

describe('the running session totals', () => {
	it('scale with the interval each reading was measured over, not with the timer', async () => {
		// `interval_seconds` is the measured gap between the two readings a rate was computed
		// from. If the totals were accumulated against the *timer* period instead, changing the
		// refresh rate mid-session would silently multiply them.
		respond({
			system_vitals: () =>
				Promise.resolve({
					...VITALS,
					network: { down_bytes_per_second: 1024, up_bytes_per_second: 0, interval_seconds: 10 },
					disk_io: { read_bytes_per_second: 0, write_bytes_per_second: 0, interval_seconds: 10 }
				})
		});

		const { container } = render(HomeView, { props: { pollMs: 0 } });

		// 1 kB/s over the 10 s the reading covers is 10 kB, whatever the timer was set to — and
		// the dashboard is paused here, so no timer ran at all.
		// Phase 61D.3: the totals key the network card's bar.
		await waitFor(() => expect(figureFor(container, 'network', 'Downloaded')).toBe('10 kB'));
	});
});

describe('the CPU header-aside', () => {
	// Phase 24B retired the Sensors/thermal-row card entirely (its data still backs the Markdown
	// export, `tests/phase-24b/Home.test.ts` covers that) — the CPU card's header-aside now shows
	// only the package reading and the core count, and the package reading disappears cleanly
	// rather than becoming a dash when unreadable.
	it('shows the model name, the core count and the package reading', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await waitFor(() => expect(container.querySelector('article[data-metric=cpu] .reading-value')).not.toBeNull());

		// Phase 61D.3: the model is named in the head, clock and package beside the figure, and the
		// core count over the per-core columns.
		expect(hardware(container, 'cpu')).toBe('Test CPU');
		expect(figureFor(container, 'cpu', 'Speed')).toBe('2.4 GHz');
		expect(figureFor(container, 'cpu', 'Package')).toBe('54°C');
		expect(figureFor(container, 'cpu', '4 Cores')).toBe('busiest 20%');
	});

	it('drops the package badge, but keeps the model name and core count, on a machine with no thermal driver', async () => {
		respond({
			system_vitals: () => Promise.resolve({ ...VITALS, temperature: null, temperatures: [] })
		});
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await waitFor(() => expect(container.querySelector('article[data-metric=cpu] .reading-value')).not.toBeNull());

		expect(hardware(container, 'cpu')).toBe('Test CPU');
		expect(figureFor(container, 'cpu', 'Speed')).toBe('2.4 GHz');
		// Phase 61D.3 keeps a slot for the package reading in every card of this shape, so it reads
		// as not measured rather than vanishing — and never as a fabricated 0°C.
		expect(figureFor(container, 'cpu', 'Package')).toBe('—');
		expect(figureFor(container, 'cpu', '4 Cores')).toBe('busiest 20%');
		expect(container.textContent).not.toMatch(/0°C/);
	});
});

describe('the throughput chart', () => {
	// Phase 61D.3: the Network card draws download above an axis and upload below it, on one
	// ceiling (`Silhouette` since Phase 64); the Disk card does the same for read and write.
	it('draws one chart on the network card', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await waitFor(() =>
			expect(container.querySelectorAll('article[data-metric=network] [data-testid="mirror-chart"]')).toHaveLength(1)
		);
		expect(container.querySelectorAll('article[data-metric=network] [data-testid="sparkline"]')).toHaveLength(0);
	});

	it('records a poll that measured nothing as a gap, never as a zero', async () => {
		// The card used to show four numbers. A number that silently means "we did not look" is
		// the failure a chart makes visible, and only if the missing sample stays missing.
		let call = 0;
		respond({
			system_vitals: () => {
				call += 1;
				return Promise.resolve(call === 1 ? { ...VITALS, network: null } : VITALS);
			}
		});

		const { container } = render(HomeView, { props: { pollMs: 60 } });
		await waitFor(() => expect(polls()).toBeGreaterThanOrEqual(2), { timeout: 2000 });

		const network = container.querySelector('article[data-metric=network] [data-testid="mirror-chart"]');
		expect(network?.getAttribute('data-missing')).toBe('1');
		expect(Number(network?.getAttribute('data-measured'))).toBeGreaterThanOrEqual(1);
	});

	it('names both directions in the statement a screen reader gets', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await waitFor(() =>
			expect(container.querySelectorAll('article[data-metric=network] [data-testid="mirror-chart"]')).toHaveLength(1)
		);

		expect(screen.getByText(/Network download and upload/)).toBeInTheDocument();
	});

	it('still shows both rates as figures', async () => {
		// The chart shows the shape; the exact number is still the thing you act on. Replacing
		// figures with a picture would be a downgrade dressed as a redesign.
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await waitFor(() => expect(container.querySelector('article[data-metric=network] .reading-value')).not.toBeNull());

		const card = container.querySelector('article[data-metric=network]')?.textContent ?? '';
		expect(card).toMatch(/2\.0 kB\/s/); // down, in the headline
		expect(figureFor(container, 'network', 'Upload')).toBe('1.5 kB/s');
	});
});

describe('colour', () => {
	// Phase 31H merged the three Smart Scan pillars into the Smart Action Hub's own cards —
	// there is no separate pillar to key against a card below any more, because the card is the
	// pillar now. `tests/phase-21a/DashboardColour.test.ts` owns the fuller invariant (hub cards
	// vs. hardware cards, and RAM Page Cache's deliberate share of Memory's hue); the tests below
	// keep this file's own narrower claims about where the hue may and may not appear.
	// Phase 61C retired the Command Strip pillars and their jewel pills: Home is now a focal over
	// four ruled instruments. The claims survive in the new grammar — every figure keyed to its
	// own metric, the hue on the data (figure, trace, bars) and never washed over a surface.
	it('gives each focal figure its own metric, and no two the same', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		const metrics = [...container.querySelectorAll('.home [data-metric]:not(.instrument)')].map((el) =>
			el.getAttribute('data-metric')
		);

		expect(metrics).toEqual(['cleanup', 'updates']);
	});

	it('no longer renders a separate Updates or Cleanable space card below the focal', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		expect(container.querySelector('.updates-card')).toBeNull();
		expect(container.querySelector('.cleanup-card')).toBeNull();
	});

	it('keeps the instrument cells flat, never a metric-tinted wash at rest', () => {
		const base = STYLE.match(/\n\t\.instrument \{([^}]*)\}/)?.[1] ?? '';
		expect(base, '.instrument base rule not found').toBeTruthy();
		expect(base).not.toMatch(/background:/);
		expect(base).not.toMatch(/--metric-|color-mix/);
	});

	it('gives every instrument trace its own hue through the chart s own hook', () => {
		// Phase 61D.3: each card names its hue once as `--metric`, and the plot hands that to
		// the chart's `--spark-ink`.
		expect(STYLE).toMatch(/\n\t\.plot \{[^}]*--spark-ink:\s*var\(--metric\);/);
		const inks = ['cpu', 'memory', 'disk', 'network'].map((name) => {
			const rule = STYLE.match(new RegExp(`\\.instrument\\[data-metric='${name}'\\]\\s*\\{([^}]*)\\}`))?.[1] ?? '';
			return rule.match(/--metric:\s*([^;]+);/)?.[1].trim();
		});
		expect(inks).toEqual(['var(--metric-cpu)', 'var(--metric-memory)', 'var(--metric-disk)', 'var(--metric-network)']);
	});

	it('keeps the six metric hues distinct, and none of them the danger red', () => {
		const names = ['cpu', 'memory', 'network', 'disk', 'updates', 'cleanup'];
		const values = names.map((name) => {
			const match = TOKENS.match(new RegExp(`--metric-${name}:\\s*([^;]+);`));
			expect(match, `--metric-${name} is not defined in app.css`).not.toBeNull();
			return match![1].trim().toLowerCase();
		});

		expect(new Set(values).size).toBe(names.length);

		// `--color-danger` owns red on this canvas. A metric that happened to be red would read
		// as an alarm every time the machine was merely busy.
		const danger = TOKENS.match(/--color-danger:\s*([^;]+);/)![1].trim().toLowerCase();
		expect(values).not.toContain(danger);
	});

	it('leaves every hue in the tokens file, not in the component', () => {
		// The 19A rule, re-asserted here because raising the chroma is exactly the change that
		// tempts somebody to paste a brighter hex into the component to see how it looks.
		expect(STYLE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
		expect(STYLE).not.toMatch(/rgba?\(/);
	});
});
