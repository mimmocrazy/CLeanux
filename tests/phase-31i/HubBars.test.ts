/**
 * Phase 31I — the Smart Action Hub's own indicator bars.
 *
 * Superseded by Phase 31R: the Command Strip redesign replaced the three hub cards (headline +
 * `<dl>` breakdown + this phase's proportional `.hub-bar`) with `.cmd-item` capsules that report
 * one line — a single `.cmd-num` figure, no bar, no per-source segments. Cleanable Space and
 * System Updates no longer draw a tiled bar; RAM Page Cache no longer draws a fill against total
 * RAM. That level of detail now lives only on the Cleaner/Updates tabs the capsule navigates to.
 *
 * What is worth pinning here, now that the feature itself is gone, is that it stays gone: no
 * `.hub-bar`/`.hub-bar-segment`/`.hub-bar-fill` rule should reappear in `HomeView.svelte`'s
 * stylesheet or markup by accident. Current Command Strip coverage lives in
 * `tests/phase-31r/CommandStrip.test.ts`.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { SystemVitals } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const SRC = resolve(__dirname, '../../src');
const HOME_SOURCE = readFileSync(join(SRC, 'lib/HomeView.svelte'), 'utf8');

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
	temperature: null,
	temperatures: [],
	network: { down_bytes_per_second: 0, up_bytes_per_second: 0, interval_seconds: 1 },
	disk_io: { read_bytes_per_second: 0, write_bytes_per_second: 0, interval_seconds: 1 },
	cpu_frequency_ghz: null,
	cpu_model_name: 'Test CPU',
	task_summary: { process_count: 1, top_by_memory: null },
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

describe('the Smart Action Hub bar/fill classes stay retired', () => {
	it('declares no .hub-bar, .hub-bar-segment or .hub-bar-fill rule anywhere', () => {
		expect(HOME_SOURCE).not.toMatch(/\.hub-bar\b/);
		expect(HOME_SOURCE).not.toMatch(/\.hub-bar-segment\b/);
		expect(HOME_SOURCE).not.toMatch(/\.hub-bar-fill\b/);
	});

	it('renders no such element for any Command Strip capsule', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		expect(container.querySelector('.hub-bar')).toBeNull();
		expect(container.querySelector('.hub-bar-segment')).toBeNull();
		expect(container.querySelector('.hub-bar-fill')).toBeNull();
	});
});
