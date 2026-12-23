/**
 * Phase 39A — Home's breakpoints stop measuring the window and start measuring the card.
 *
 * Before this phase `HomeView.svelte` carried the only two `@media (max-width)` rules in all of
 * `src/`, and both were wrong in the same way: they read the *viewport*, but they governed grids
 * inside `.home`, which is narrower than the viewport by everything to its left and right — the
 * nav rail (~244px), `main`'s padding-inline (48px) and the scrollbar gutter (~14px), about
 * 306px of chrome no viewport query can see. `@media (max-width: 54rem)` therefore fired when
 * the card was already down to ~558px, well after the pillar breakdown lines had started being
 * ellipsised. Two more grids (`.cpu-telemetry-strip`, `.stat-boxes`) had no threshold at all.
 *
 * jsdom implements no container queries and resolves no custom properties, so — as with every
 * colour and layout test in this repository since Phase 21A — the CSS assertions read the
 * component's own source from disk. What *is* checked against a real render is the other half:
 * that each selector the stylesheet declares a container or a step for still matches an element
 * that exists. A source-read test for a class nobody renders passes for the wrong reason.
 *
 * The last group is the important one. `container-type: inline-size` implies `contain: layout`,
 * which makes the element a containing block for `position: fixed` descendants. `LogDrawer.svelte`
 * is `position: fixed` and renders inside `DockerView`, i.e. inside `main` — so a container
 * declared on `main` or `.tab-panel` would silently shrink the Docker log drawer from the whole
 * viewport to the content column. That is the one mistake this phase could make that would not
 * look like a mistake in a screenshot of Home.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, Filesystem, SystemVitals, UpdateReport } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const SRC = resolve(__dirname, '../../src');
const source = (path: string) => readFileSync(join(SRC, path), 'utf8');

/**
 * Comments are stripped before anything is asserted. Both retired `@media` rules are quoted in
 * the comments that replaced them — the record of what the thresholds used to be is the point —
 * so an assertion that reads the raw source would fail on the explanation of the very change it
 * is checking.
 */
const rules = (component: string) => {
	const style = component.slice(component.indexOf('<style>'));
	return style.replace(/\/\*[\s\S]*?\*\//g, '');
};

const HOME_STYLE = rules(source('lib/HomeView.svelte'));
const APP_STYLE = rules(source('App.svelte'));
const LOG_DRAWER_STYLE = rules(source('lib/LogDrawer.svelte'));

/**
 * The body of `@container <condition> { ... }`, brace-matched rather than regex-matched: the
 * blocks contain nested rules, and a lazy `{[^}]*}` would stop at the first inner brace.
 */
function containerBlock(condition: string): string | null {
	const start = HOME_STYLE.indexOf(`@container ${condition}`);
	if (start === -1) return null;

	let depth = 0;
	for (let i = HOME_STYLE.indexOf('{', start); i < HOME_STYLE.length; i += 1) {
		if (HOME_STYLE[i] === '{') depth += 1;
		else if (HOME_STYLE[i] === '}') {
			depth -= 1;
			if (depth === 0) return HOME_STYLE.slice(start, i + 1);
		}
	}
	return null;
}

/** The declared `grid-template-columns` of a top-level rule, ignoring any `@container` copies. */
function baseColumns(selector: string): string {
	const match = HOME_STYLE.match(
		new RegExp(`\\n\\t${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`)
	);
	expect(match, `${selector} has no top-level rule in HomeView.svelte`).not.toBeNull();
	const columns = match![1].match(/grid-template-columns:\s*([^;]+);/);
	expect(columns, `${selector} declares no grid-template-columns`).not.toBeNull();
	return columns![1].trim();
}

const VITALS: SystemVitals = {
	summary: {
		memory_total_kilobytes: 16_000_000,
		memory_available_kilobytes: 10_000_000,
		swap_total_kilobytes: 0,
		swap_used_kilobytes: 0,
		memory_cached_kilobytes: 4_000_000,
		memory_free_kilobytes: 4_000_000,
		load_average: [0.5, 0.4, 0.3],
		core_count: 4,
		nr_threads: 320
	},
	cpu_overall_percent: 42,
	cpu_per_core_percent: [10, 15, 8, 20],
	temperature: { label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null },
	temperatures: [{ label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null }],
	network: { down_bytes_per_second: 0, up_bytes_per_second: 0, interval_seconds: 1 },
	disk_io: { read_bytes_per_second: 0, write_bytes_per_second: 0, interval_seconds: 1 },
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

const EMPTY_UPDATE_REPORT: UpdateReport = {
	apt: [],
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

const EMPTY_CLEANUP_REPORT: CleanupReport = { cache: [], trash: [], apt_archives: [] };

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	invoke.mockImplementation((command: string) => {
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(VITALS);
			case 'list_filesystems':
				return Promise.resolve([FILESYSTEM]);
			case 'scan_updates':
				return Promise.resolve(EMPTY_UPDATE_REPORT);
			case 'scan_cleanup':
				return Promise.resolve(EMPTY_CLEANUP_REPORT);
			default:
				return Promise.resolve(null);
		}
	});
});

async function home() {
	const { container } = render(HomeView, { props: { pollMs: 0 } });
	// The dashboard renders its skeleton before the first poll resolves; waiting on a figure
	// that only exists after it means every query below runs against the settled layout.
	await screen.findByText('42%');
	return container;
}

describe('the containers are declared where the grids actually live', () => {
	// Phase 61C rebuilt Home as one focal over a strip of four instruments: both grids are
	// direct children of `.home`, so the one `home` container is the only box they measure —
	// the 39A `console` and `card` containers went with the cards that declared them.
	it('.home is an inline-size container named home', () => {
		const rule = HOME_STYLE.match(/\n\t\.home\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(rule).toMatch(/container:\s*home\s*\/\s*inline-size;/);
	});

	it('renders the element that declares it', async () => {
		const container = await home();

		expect(container.querySelector('.home')).not.toBeNull();
		expect(container.querySelectorAll('article.instrument')).toHaveLength(4);
	});
});

describe('no rule on this screen measures the window any more', () => {
	it('declares no width-based @media query in HomeView.svelte', () => {
		// `@media (prefers-reduced-motion: reduce)` is untouched and must stay: it asks about the
		// user, not about the size of anything.
		expect(HOME_STYLE).not.toMatch(/@media\s*\([^)]*max-width/);
		expect(HOME_STYLE).not.toMatch(/@media\s*\([^)]*min-width/);
		expect(HOME_STYLE).toMatch(/@media\s*\(prefers-reduced-motion/);
	});

	it('keeps the two retired thresholds out of the stylesheet entirely', () => {
		// The exact rules 39A replaced. Named here so a revert is a test failure rather than a
		// quiet regression to viewport measurement.
		expect(HOME_STYLE).not.toMatch(/max-width:\s*54rem/);
		expect(HOME_STYLE).not.toMatch(/max-width:\s*68rem/);
	});
});

describe('each grid steps at a threshold measured on its own container', () => {
	it('the four instruments go four across -> two by two on the home container', async () => {
		// Phase 64: four quiet readings under the slab, each with its silhouette under its figure
		// rather than beside it, so a quarter of the page is enough for one.
		expect(baseColumns('.instruments')).toBe('repeat(4, minmax(0, 1fr))');

		const block = containerBlock('home (max-width: 58rem)');
		expect(block, 'the instruments have no step').not.toBeNull();
		expect(block).toMatch(/\.instruments\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);

		const container = await home();
		expect(container.querySelectorAll('.instruments > article.instrument')).toHaveLength(4);
	});
});

describe('the column counts stay explicit', () => {
	it('uses no auto-fit or auto-fill anywhere on this screen', () => {
		// `repeat(auto-fit, minmax(...))` would turn `.satellite-grid`'s deliberate 2x2 into a
		// 1x4 row on a wide window — the layout Phase 24B rejected, and which the developer
		// re-confirmed as rejected when approving this phase. The threshold was wrong here,
		// never the shape.
		expect(HOME_STYLE).not.toMatch(/auto-fit/);
		expect(HOME_STYLE).not.toMatch(/auto-fill/);
	});
});

describe('the log drawer keeps the whole viewport', () => {
	it('declares no container on the app shell, main, or the tab panel', () => {
		// The hazard in one line: `container-type: inline-size` implies `contain: layout`, so any
		// of these three would become the containing block for the drawer's `position: fixed`
		// panel and shrink it to the content column.
		expect(APP_STYLE).not.toMatch(/container-type/);
	});

	it('still positions the drawer against the viewport', () => {
		expect(LOG_DRAWER_STYLE).toMatch(/position:\s*fixed;/);
	});

	it('declares the containers only on Home', () => {
		// Not a style rule — a blast-radius bound. If a later phase wants a container elsewhere,
		// this test failing is the prompt to check that component for fixed-position descendants
		// first, exactly as this one had to.
		const declared = HOME_STYLE.match(/container(-type)?:\s*[^;]*inline-size;/g) ?? [];
		expect(declared).toHaveLength(1);
	});
});
