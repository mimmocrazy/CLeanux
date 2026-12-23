/**
 * Phase 31O — Home UX Polish: Hover Affordance, Polling Interval & Visual Balance.
 *
 * Three independent, isolated fixes to `HomeView.svelte`:
 *
 * 1. The four hardware cards (CPU, Memory, Disk, Network) are passive telemetry — clicking
 *    one does nothing — so the Step-Not-Ring hover wash they used to share with the (genuinely
 *    clickable) Smart Action Hub cards above is gone, replaced by `cursor: default`.
 * 2. The refresh-interval pill used to live in the page header (`App.svelte`'s `homeActions`
 *    snippet), controlling four cards it did not sit next to. It now renders inside
 *    `HomeView.svelte` itself, on its own bar directly above the grid it paces.
 * 3. The Smart Action Hub's two three-way bars (System Updates violet, Cleanable Space lime)
 *    and their legend swatches no longer paint at full saturation — each step is `color-mix`ed
 *    toward the surrounding surface tone, calmer against the four already-quiet hardware cards
 *    below. The `--hub-*`/`--metric-*` tokens themselves are untouched (`tests/phase-31j` still
 *    pins their exact hex); only the paint drawn from them is muted.
 *
 * `tests/phase-29/HomeCardIdentity.test.ts` is updated in place for item 1 (it used to pin the
 * now-removed hover rule); this file is the new, item-specific coverage.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, Filesystem, SystemVitals, UpdateReport } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const SRC = resolve(__dirname, '../../src');
const HOME_SOURCE = readFileSync(join(SRC, 'lib/HomeView.svelte'), 'utf8');
const HOME_STYLE = HOME_SOURCE.slice(HOME_SOURCE.indexOf('<style>'));
const APP_SOURCE = readFileSync(join(SRC, 'App.svelte'), 'utf8');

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

function filesystem(overrides: Partial<Filesystem> = {}): Filesystem {
	return {
		source: '/dev/nvme0n1p2',
		mount_point: '/',
		fs_type: 'ext4',
		capacity: {
			total_bytes: 500_000_000_000,
			used_bytes: 300_000_000_000,
			available_bytes: 200_000_000_000
		},
		medium_label: 'NVMe SSD',
		...overrides
	};
}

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

function respond() {
	invoke.mockImplementation((command: string) => {
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(VITALS);
			case 'list_filesystems':
				return Promise.resolve([filesystem()]);
			case 'scan_updates':
				return Promise.resolve(EMPTY_UPDATE_REPORT);
			case 'scan_cleanup':
				return Promise.resolve(EMPTY_CLEANUP_REPORT);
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

describe('item 1 — a hardware card is hover-affordant only through the one button it holds', () => {
	it('declares no `.metric-card:hover` rule at all', () => {
		expect(HOME_STYLE).not.toMatch(/\.metric-card:hover/);
	});

	it('takes its pointer from the `.cell-link` button, never from the card itself', () => {
		// Phase 31O made the cards passive because they did nothing on click. Since Phase 61C each
		// card holds one real `<button class="cell-link">` that names where it goes ("— show running
		// apps") in its accessible label, and Phase 61D.3 lets the card answer a hover because the
		// whole of it is that button. The pointer still belongs to the button: the structural rule
		// claims none, so nothing that is not a control ever looks like one.
		const structural = HOME_STYLE.match(/\n\t\.instrument \{([^}]*)\}/)?.[1] ?? '';
		expect(structural, '.instrument base rule not found').toBeTruthy();
		expect(structural).not.toMatch(/cursor:\s*pointer/);
		expect(HOME_STYLE).toMatch(/\.cell-link \{[^}]*cursor:\s*pointer;/);
		expect(HOME_STYLE).toMatch(/\.instrument > :not\(\.cell-link\) \{[^}]*pointer-events:\s*none;/);
	});
});

describe('item 2 — the refresh-interval pill moved from the page header into HomeView', () => {
	// Phase 61B: App.svelte imports RefreshInterval again, but for the Applications filter bar
	// (its process-list interval), never as a Home header action — Home's own stays in HomeView.
	it('App.svelte keeps the interval out of the Home header — its homeActions holds only Export — and uses RefreshInterval only in the filter bar', () => {
		// Phase 61C: the Home header gained an Export icon button beside Refresh (`homeActions`);
		// the interval control itself still lives in HomeView, never in that header.
		const actions = APP_SOURCE.match(/\{#snippet homeActions\(\)\}([\s\S]*?)\{\/snippet\}/)?.[1] ?? '';
		expect(actions).toMatch(/Export system report/);
		expect(actions).not.toMatch(/RefreshInterval/);
		const uses = [...APP_SOURCE.matchAll(/<RefreshInterval[\s\S]*?\/>/g)].map((m) => m[0]);
		expect(uses).toHaveLength(1);
		expect(uses[0]).toMatch(/refresh_seconds/);
		expect(uses[0]).not.toMatch(/vitals_poll_ms/);
	});

	it('App.svelte wires HomeView\'s onIntervalChange to the vitals_poll_ms preference', () => {
		expect(APP_SOURCE).toMatch(/onIntervalChange=\{[\s\S]{0,120}?vitals_poll_ms/);
	});

	it('renders the interval control inside HomeView, in the "Right now" heading above the instruments', async () => {
		const { container } = render(HomeView, { props: { pollMs: 5000, onIntervalChange: vi.fn() } });
		await screen.findByText('42%');

		const control = screen.getByRole('combobox', { name: 'Automatic refresh' });
		const now = container.querySelector('section.now')!;
		expect(now.contains(control)).toBe(true);
		// Document order: the control comes before the instrument strip it governs.
		const instruments = now.querySelector('.instruments')!;
		expect(control.compareDocumentPosition(instruments) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('reports the chosen milliseconds through onIntervalChange, not onNavigate', async () => {
		const onIntervalChange = vi.fn();
		render(HomeView, { props: { pollMs: 5000, onIntervalChange } });
		await screen.findByText('42%');

		await fireEvent.click(screen.getByRole('combobox', { name: 'Automatic refresh' }));
		await fireEvent.click(screen.getByRole('option', { name: '10 s' }));

		expect(onIntervalChange).toHaveBeenCalledWith(10_000);
	});

	it('is renderable with no onIntervalChange supplied at all — a no-op default, like onNavigate', async () => {
		render(HomeView, { props: { pollMs: 5000 } });
		await screen.findByText('42%');

		await fireEvent.click(screen.getByRole('combobox', { name: 'Automatic refresh' }));
		await expect(
			fireEvent.click(screen.getByRole('option', { name: 'Off' }))
		).resolves.not.toThrow();
	});
});

// Item 3 (Smart Action Hub bars/swatches muted) is superseded by Phase 31R: the Command
// Strip redesign dropped the multi-segment breakdown bars and legend swatches entirely —
// each `.console-pillar` capsule reports one line ("Cleanable Space: 6.2 GB") rather than a
// per-source breakdown, so there is no `.hub-bar-segment`/`.hub-swatch` left to mute. That
// level of detail now lives only on the Cleaner/Updates tabs the capsule navigates to.
// See `tests/phase-31r/CommandStrip.test.ts` for the capsules' current coverage.

// Retired in Phase 61A together with the hub tokens themselves (see tests/phase-31j): they had
// no reader left after Phase 31R, and the Spec Sheet token sheet carries no unread tokens.
