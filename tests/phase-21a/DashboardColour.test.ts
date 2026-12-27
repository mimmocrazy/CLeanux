/**
 * Phase 21A — the dashboard gets colour, and colour has to mean something.
 *
 * The risk this file exists to guard is not "the cards are grey". It is the opposite: that hue
 * spreads from the marks it belongs to onto the titles, the figures and the borders, and the
 * app ends up back where Phase 19A found it — a screen tinted by where you are rather than by
 * what it is showing. So the assertions run in both directions.
 *
 * **Where colour must be.** Every card declares one metric, no two declare the same one, and
 * every segment of a bar is keyed by a legend swatch drawn from the same tone. A three-part bar
 * above three labels with nothing connecting them is decoration; the swatch is what makes it a
 * chart, and `data-tone` is the single attribute both the segment and its swatch read, so they
 * cannot drift apart without the markup itself being visibly wrong.
 *
 * **Where colour must not be.** The card title, the headline figure and the card's border take
 * their colour from ink tokens, checked against the component's own stylesheet rather than
 * against a rendered pixel — jsdom does not resolve custom properties, and a rule like "the
 * headline is never hued" is true of the source or it is not true at all.
 *
 * The empty branches get their own test because they are the ones a colour pass tends to
 * forget: a card that has not been scanned must still render nothing at all rather than an
 * unpopulated bar, which would be a coloured claim about a measurement nobody has taken.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, Filesystem, SystemVitals, UpdateReport } from '../../src/lib/types';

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
	temperatures: [{ label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null }],
	network: { down_bytes_per_second: 2048, up_bytes_per_second: 1536, interval_seconds: 1.5 },
	disk_io: { read_bytes_per_second: 4096, write_bytes_per_second: 0, interval_seconds: 1.5 },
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

const CLEANUP: CleanupReport = {
	cache: [
		{
			name: 'thumbnails',
			path: '/home/u/.cache/thumbnails',
			size_bytes: 3_000_000,
			original_path: null,
			deleted_at: null
		}
	],
	trash: [
		{
			name: 'old.iso',
			path: '/home/u/.local/share/Trash/files/old.iso',
			size_bytes: 1_000_000,
			original_path: '/home/u/Downloads/old.iso',
			deleted_at: null
		}
	],
	apt_archives: []
};

const UPDATES: UpdateReport = {
	apt: [
		{
			name: 'curl',
			architecture: 'amd64',
			from_version: '8.0',
			to_version: '8.1',
			origin: 'resolute-updates',
			security: false,
			status: 'ready'
		}
	],
	apt_available: true,
	snaps: [],
	snap_available: true,
	snap_schedule: { timer: null, last: null, next: null },
	flatpaks: [],
	flatpak_available: true,
	context: {
		index_age_seconds: null,
		unattended_upgrades: false,
		reboot_required: false,
		reboot_required_by: []
	}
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
			case 'scan_cleanup':
				return Promise.resolve(CLEANUP);
			case 'scan_updates':
				return Promise.resolve(UPDATES);
			default:
				return Promise.resolve(null);
		}
	});
}

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	respond();
});

/** Renders and waits for the first vitals poll and the automatic scan to land, so the two
 * store-backed focal figures have something to draw.
 *
 * Phase 61C: the Command Strip capsules became the Home focal ("X can be freed", "N updates
 * pending"), and the Smart Scan button only stands in that focal before a result exists — so
 * "has something to draw" means the automatic scan on mount has finished. */
async function scanned() {
	const view = render(HomeView);
	await screen.findByText('42%');
	await waitFor(() => expect(view.container.querySelector('.updates h2')?.textContent).not.toBe('Scanning…'));
	return view;
}

describe('the metric palette', () => {
	it('defines one hue per measurement, and they are all different', () => {
		const names = ['cpu', 'memory', 'network', 'disk', 'updates', 'cleanup'];
		const values = names.map((name) => {
			const match = TOKENS.match(new RegExp(`--metric-${name}:\\s*([^;]+);`));
			expect(match, `--metric-${name} is not defined in app.css`).not.toBeNull();
			return match![1].trim().toLowerCase();
		});

		expect(new Set(values).size).toBe(names.length);
	});

	it('resolves the hue once per instrument, so no trace can pick the wrong one', () => {
		// Every chart draws `--spark-ink`. Which colour that is gets decided in exactly four
		// places, all of them here — one per hardware measurement. Phase 61D.3: each card resolves
		// its hue once as `--metric`, and the charts, the core columns and the composition bars all
		// read that one variable, so no part of a card can pick another card's hue.
		expect(STYLE).toMatch(/\.plot\s*\{[^}]*--spark-ink:\s*var\(--metric\);/);
		for (const metric of ['cpu', 'memory', 'network', 'disk']) {
			expect(STYLE).toMatch(
				new RegExp(`\\.instrument\\[data-metric='${metric}'\\]\\s*\\{\\s*--metric:\\s*var\\(--metric-${metric}\\);`)
			);
		}
	});

	it('leaves the cleanup and updates figures in ink, and colours the slice of the disk instead', () => {
		// Phase 64: the figure is ink. The colour is on the slab, on the slice the figure counts.
		expect(STYLE).not.toMatch(/color:\s*var\(--metric-(cleanup|updates)\)/);
		const slab = readFileSync(join(process.cwd(), 'src/lib/viz/diskModel.ts'), 'utf8');
		expect(slab).toMatch(/id: FREED, label: t\('Can be freed'\), bytes: freed, tone: 'cache'/);
	});
});

describe('every figure carries its own metric', () => {
	it('labels the four instruments with four distinct metrics', async () => {
		const { container } = await scanned();
		const metrics = [...container.querySelectorAll('article.instrument')].map((cell) =>
			cell.getAttribute('data-metric')
		);

		expect(metrics).toHaveLength(4);
		expect(metrics).not.toContain(null);
		expect(new Set(metrics).size).toBe(4);
	});

	it('labels the cleanup and updates figures with two metrics no instrument reuses', async () => {
		const { container } = await scanned();
		const metrics = [...container.querySelectorAll('.home [data-metric]:not(.instrument)')].map((el) => el.getAttribute('data-metric'));

		expect(metrics).toEqual(['cleanup', 'updates']);
	});

	it('draws the CPU trace once a second reading has joined the first', async () => {
		// A trace needs two points to join, and the second only arrives on the next poll — so
		// this test waits for the second reading rather than asserting on a single sample.
		let call = 0;
		respond({
			system_vitals: () => {
				call += 1;
				return Promise.resolve({ ...VITALS, cpu_overall_percent: call === 1 ? 10 : 90 });
			}
		});
		const { container } = render(HomeView, { props: { pollMs: 50 } });
		const headline = () => container.querySelector('article[data-metric=cpu] .reading-value')?.textContent;
		await waitFor(() => expect(headline()).toBe('10%'));
		await waitFor(() => expect(headline()).toBe('90%'), { timeout: 3000 });

		// The colour itself is the `--spark-ink` the instrument resolves (previous describe).
		expect(container.querySelector('article[data-metric=cpu] .plot path.line')).not.toBeNull();
	});
});

describe('the Disk meter', () => {
	it('fills in the disk hue over a neutral track, and turns danger red only when nearly full', () => {
		expect(STYLE).toMatch(/\.meter\s*\{[^}]*background:\s*var\(--color-surface-3\);/);
		expect(STYLE).toMatch(/\.fill\s*\{[^}]*background:\s*var\(--metric-disk\);/);
		expect(STYLE).toMatch(/\.fill\.tight\s*\{[^}]*background:\s*var\(--color-danger\);/);
	});
});

describe('colour stays out of the chrome', () => {
	it('leaves the instrument labels and readings in ink — the hue belongs to the data', () => {
		const reading = STYLE.match(/\n\t\.reading-value \{([^}]*)\}/)?.[1];
		expect(reading, '.reading-value rule not found').toBeDefined();
		expect(reading).not.toMatch(/--metric-|--spark-ink/);
		expect(STYLE).not.toMatch(/\.spec-label\s*\{[^}]*--metric-/);
	});

	it('keeps the section-theme cascade out of this view entirely', () => {
		// 19A's rule: only the shell components read --color-section-theme. Adding per-metric
		// colour is not a licence to reintroduce per-tab colour.
		expect(SOURCE).not.toContain('--color-section-theme');
	});
});

describe('an unmeasured figure shows no mark at all', () => {
	it('shows the pending placeholder, not a result, while the automatic scan is still in flight', async () => {
		// Phase 23A scans both on mount, so "unmeasured" is now a narrow window rather than the
		// resting state — held open here until the assertions below have run.
		respond({
			scan_cleanup: () => new Promise(() => {}),
			scan_updates: () => new Promise(() => {})
		});
		const { container } = render(HomeView);
		await screen.findByText('42%');

		for (const selector of ['.updates h2', '.titles h2']) {
			await waitFor(() => expect(container.querySelector(selector)?.textContent).toBe('Scanning…'));
		}
		// Phase 64: the disk's own picture comes from the mount table and may already stand; what
		// must not is any figure the scans have yet to give.
		expect(container.querySelector('.titles [data-figure]')).toBeNull();
		expect(screen.queryByText(/can be freed/i)).toBeNull();
		expect(container.querySelector('.updates .managers')).toBeNull();
	});

	it('renders no Disk mark when the mount table could not be read', async () => {
		respond({ list_filesystems: () => Promise.reject(new Error('nope')) });
		const { container } = render(HomeView);

		await waitFor(() => expect(container.querySelector('article[data-metric=disk] .card-empty')).not.toBeNull());
		expect(container.querySelectorAll('article[data-metric=disk] .meter')).toHaveLength(0);
		expect(container.querySelectorAll('article[data-metric=disk] .fill')).toHaveLength(0);
	});

	it('reads "0 updates pending" plainly', async () => {
		respond({ scan_updates: { ...UPDATES, apt: [] } });
		const { container } = await scanned();

		expect((container.querySelector('.updates h2')?.textContent ?? '').replace(/\s+/g, ' ').trim()).toBe(
			'0 updates pending'
		);
	});
});
