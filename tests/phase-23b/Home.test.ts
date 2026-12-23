/**
 * Phase 23B — Home gets a load ramp and a sensors card. Phase 24B retired both: the sensors
 * card is gone (the Home dashboard restructured into a 2-Hero layout with a permanent identity
 * palette), and the CPU/Memory headline figures switched from `loadColor()`'s four-tier ramp to
 * a fixed identity hue (`--metric-cpu`, `--metric-memory`) that never changes with load. The one
 * place the ramp survives on Home is the per-core equalizer's alarm threshold, which now reuses
 * `--load-critical` directly rather than the full four-tier ramp: every core below 85% stays the
 * card's own cyan, and only a core actually in trouble turns red.
 *
 * `--load-*` is reserved for a bar fill or a numeric reading, never a `Badge` — that is the
 * Safe/Check-First pair's exclusive ground (`tests/phase-21b`, `tests/phase-22c`). One test here
 * still checks that boundary from the ramp's side: no `.svelte` file under `src/lib` mentions
 * `--load-` inside `Badge.svelte`'s own stylesheet.
 *
 * CSS assertions read component source from disk — jsdom resolves no custom properties, so
 * "the fill is coloured" is only checkable as "the inline `style` attribute names a token", not
 * as a rendered pixel.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { SystemVitals, Temperature } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const SRC = resolve(__dirname, '../../src');

function zone(label: string, celsius: number, ceilingMillicelsius: number | null): Temperature {
	return { label, celsius, ceiling_millicelsius: ceilingMillicelsius };
}

const BASE_VITALS: SystemVitals = {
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
	cpu_per_core_percent: [10, 55, 78, 92],
	temperature: zone('x86_pkg_temp', 54.3, null),
	temperatures: [zone('x86_pkg_temp', 54.3, null)],
	network: { down_bytes_per_second: 0, up_bytes_per_second: 0, interval_seconds: 1 },
	disk_io: { read_bytes_per_second: 0, write_bytes_per_second: 0, interval_seconds: 1 },
	cpu_frequency_ghz: 2.4,
	cpu_model_name: 'Test CPU',
	task_summary: { process_count: 180, top_by_memory: null },
	network_interface: null,
	has_baseline: true
};

function respond(vitals: SystemVitals = BASE_VITALS) {
	invoke.mockImplementation((command: string) => {
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(vitals);
			case 'list_filesystems':
				return Promise.resolve([]);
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

describe('headline figures never follow a load ramp', () => {
	it('gives the CPU reading no load-dependent colour, even at 92%', async () => {
		respond({ ...BASE_VITALS, cpu_overall_percent: 92, cpu_per_core_percent: [10, 20] });
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('92%');

		const headline = container.querySelector('article[data-metric=cpu] .reading-value') as HTMLElement;
		expect(headline.style.color).toBe('');
	});
});

describe('the sensors card is retired', () => {
	it('never renders, even when the backend reports extra thermal zones', async () => {
		respond({
			...BASE_VITALS,
			temperatures: [
				zone('x86_pkg_temp', 54.3, null),
				zone('nvme', 68.0, 95_000),
				zone('BAT0', 31.0, null)
			]
		});
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		expect(container.querySelector('.sensors-card')).toBeNull();
		expect(container.querySelector('.thermal-zone')).toBeNull();
	});
});

describe('the load ramp stays out of Badge', () => {
	it('is never read by Badge.svelte, which is Safe/Check-First and --state-* territory only', () => {
		const badge = readFileSync(join(SRC, 'lib/Badge.svelte'), 'utf8');
		expect(badge).not.toContain('--load-');
	});
});
