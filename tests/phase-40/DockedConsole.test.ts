/**
 * Phase 40 — Docked Actions: the Smart Scan console loses its header tier.
 *
 * Phase 38 gave the console two tiers: a header row (live dot + title, the scan and export
 * buttons) above `.console-pillars-grid`. That row cost ~44px of Home's vertical budget and its
 * height was set by the Uiverse scan pill, not by anything the row said — four words on a 44px
 * line. At 1440x900, this app's own default window since Phase 39A, that was the difference
 * between the Disk + Network card row clearing the fold and being cut by it:
 *
 *   900 - 20 (--window-inset) - 60 (titlebar) - 59 (page header) - 12 (shell gutter) = ~749px
 *   visible, against 20 + 221 + 20 + 21 + 20 + 230 + 20 + 230 = 782px of Home. 33px short.
 *
 * This phase makes the same block the console's first *column* (`.console-dock`) instead of a
 * row above it, which removes the tier without dropping a single label, value or breakdown line,
 * hiding one behind a tooltip, or introducing any new state. The card's height becomes the
 * pillar row's height (~136px), and the stack fits with room to spare.
 *
 * What is asserted where: jsdom resolves no container queries and no custom properties, so the
 * CSS claims read the component's own source from disk — the idiom `tests/phase-19a/tokens.test.ts`
 * documents — with comments stripped first, since the comments this phase added quote the very
 * declarations some of these assertions require to be absent. Structure and behaviour are checked
 * against a real render: a source-read test for a class nobody renders passes for the wrong reason.
 *
 * The Phase 38 and 39A contracts this revises are updated in place in their own files
 * (`tests/phase-38/ConsolePillars.test.ts`, `tests/phase-39a/ContainerQueries.test.ts`) rather
 * than repeated here. Everything about the pillars themselves — `data-metric`, the jewel accents,
 * the state labels, the honest breakdown lines — is unchanged by this phase and stays pinned
 * there and in `phase-14`, `19e`, `21a`, `22b`, `23a`, `24b`, `31h`.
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
const SOURCE = readFileSync(join(SRC, 'lib/HomeView.svelte'), 'utf8');

/**
 * Comments are stripped before anything is asserted. The Phase 40 comments explain the removal
 * of `border-top`/`padding-top` by naming them, and narrate the retired `.console-header` by
 * name too — an assertion reading the raw source would fail on the explanation of the very
 * change it is checking.
 */
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>')).replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of a top-level rule, i.e. one indented by a single tab inside `<style>`. */
function rule(selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	const match = STYLE.match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'));
	expect(match, `${selector} has no top-level rule in HomeView.svelte`).not.toBeNull();
	return match![1];
}

/**
 * The body of `@container <condition> { ... }`, brace-matched rather than regex-matched: the
 * blocks contain nested rules, and a lazy `{[^}]*}` would stop at the first inner brace.
 */
function containerBlock(condition: string): string | null {
	const start = STYLE.indexOf(`@container ${condition}`);
	if (start === -1) return null;

	let depth = 0;
	for (let i = STYLE.indexOf('{', start); i < STYLE.length; i += 1) {
		if (STYLE[i] === '{') depth += 1;
		else if (STYLE[i] === '}') {
			depth -= 1;
			if (depth === 0) return STYLE.slice(start, i + 1);
		}
	}
	return null;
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

async function home(props: Record<string, unknown> = {}) {
	const { container } = render(HomeView, { props: { pollMs: 0, ...props } });
	// The dashboard renders its skeleton before the first poll resolves; waiting on a figure that
	// only exists after it means every query below runs against the settled layout.
	await screen.findByText('42%');
	return container;
}

describe('the header tier is gone, and nothing went with it', () => {
	it('declares no .console-header rule and renders no .console-header element', async () => {
		// The class name immediately followed by `{`, `,` or `[` in a selector — a doc comment
		// naming the retired class in prose is history, not a rule. (Comments are stripped from
		// STYLE anyway; this shape is what the check would need against raw source.)
		expect(STYLE).not.toMatch(/\.console-header\s*[{,[]/);

		const container = await home();
		expect(container.querySelector('.console-header')).toBeNull();
	});
});



describe('fix, post-40, round 2 — a query container cannot target itself', () => {
	// The developer's own diagnosis, verified against the CSS Containment spec
	// (https://drafts.csswg.org/css-contain-3/#container-rule) before acting on it: a container
	// query's style rules apply only to the query container's *descendants*. `.console-card` was
	// both the "console" container and the target of `@container console (max-width: 58rem) {
	// .console-card { grid-template-columns: minmax(0, 1fr); } }` — a self-reference no browser
	// ever honours, spec-mandated rather than an engine quirk. That rule was inert from the day
	// Phase 40 shipped: `.console-card` never dropped to one column at any width, no matter how
	// narrow, which is why the round-1 pillar-crush fix above could only ever be a floor, never
	// the real fix — the row it was flooring was never supposed to still be there.
	it('never asks .console-card to style itself from inside its own named container', () => {
		const ownContainerBlock = containerBlock('console (max-width: 58rem)');
		expect(ownContainerBlock, 'the old, inert self-targeting step must not come back').toBeNull();
	});
});

describe('the container steps are recalibrated for a card that spends ~230px on the dock', () => {

	it('retires the Phase 39A thresholds rather than leaving them to fire early', () => {
		// 46rem and 30rem were calibrated for a card whose full width went to the pillars. With
		// the dock taking a column, both would fire long after the pillars had run out of room.
		expect(STYLE).not.toMatch(/@container console \(max-width: 46rem\)/);
		expect(STYLE).not.toMatch(/@container console \(max-width: 30rem\)/);
	});
});

describe('the Uiverse button was not shrunk to buy the space', () => {
	// The preview's Direction B scaled the scan pill (7px 16px, 12px text, 3px border) and the
	// export control (2rem -> 1.75rem) and listed that honestly as a cost against Phase 31B's
	// "restored verbatim". Docked as a column, the button no longer sets the row's height — the
	// pillars do — so the cost is not necessary and was not paid. This is the regression guard.
	it('keeps .animated-button at its Phase 31B geometry', () => {
		const button = rule('.animated-button');
		expect(button).toContain('padding: 10px 22px');
		expect(button).toMatch(/font-size:\s*13px/);
		expect(button).toMatch(/border:\s*4px solid;/);
	});
});

