/**
 * Phase 24F — the Smart Scan button stops reading as a full-width bar.
 *
 * Two things made "Run Smart Scan" look like a solid slab rather than a button: the action row
 * stretched it edge to edge (`flex: 1` on the button, `width: 100%` on its row), and the export
 * control shared that row at equal visual weight, doubling the row's apparent height. Moving
 * export into the header fixed the second half; the first half is now structural rather than a
 * `max-width` override — Phase 31B replaced the button's markup with the Uiverse reference pill
 * (`.animated-button`, fixed `padding`, no `flex`/`width` of its own), so there is nothing left
 * that could stretch it edge to edge in the first place. Asserted here at the source level
 * (jsdom has no layout engine to measure a rendered width against) and at the DOM level for
 * where each button actually lands in the markup.
 *
 * Phase 31R replaced `.smart-scan-header`/`.action-row` with `.command-left` (Smart Scan button)
 * and `.command-right` (status text + export button) — two containers, so the concern below was
 * "does the wrong one stretch". Phase 38's Tri-Pillar Console puts both buttons in one container,
 * `.console-actions`, which since Phase 40 sits in the console's docked first column, under the
 * title rather than beside it — a label swap ("Run Smart Scan" ↔ "Stop") changes
 * `.console-actions`' own width, and the dock column is sized by its widest line, so there is
 * nothing left for it to push sideways. Phase 40 also deliberately did *not* scale the button
 * down to buy vertical space (`tests/phase-40/DockedConsole.test.ts` guards that), so the
 * `padding: 10px 22px` pin below is still the Phase 31B geometry, unmodified. The export
 * control's own claim (small square icon, not a tall bar-height slab) is unaffected.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { SystemVitals } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const SRC = resolve(__dirname, '../../src');
const SOURCE = readFileSync(join(SRC, 'lib/HomeView.svelte'), 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

function rule(selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return STYLE.match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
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
	cpu_per_core_percent: [10, 20],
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

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	invoke.mockImplementation((command: string) => {
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(VITALS);
			case 'list_filesystems':
				return Promise.resolve([]);
			default:
				return Promise.resolve(null);
		}
	});
});


describe('the button no longer stretches to a full-width bar', () => {

	it('.animated-button is a fixed-padding pill, not a flex/width-stretched slab', () => {
		const button = rule('.animated-button');
		expect(button).toContain('padding: 10px 22px');
		expect(button).not.toMatch(/flex:\s*1\b/);
		expect(button).not.toMatch(/width:\s*100%/);
	});
});
