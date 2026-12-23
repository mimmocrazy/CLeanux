/**
 * Phase 31J — the CPU card's 4-cell telemetry strip, which replaced the 14 per-core rings.
 *
 * The rings were illegible at card size; `Load 1m/5m/15m` and `Tasks / Threads` are figures a
 * person actually reads at a glance. Two things are worth pinning: the rings are really gone
 * (not just visually hidden), and every cell degrades to an em-dash — never a fabricated
 * zero — when its own reading has not arrived, matching the non-fabrication convention the
 * rest of this dashboard already follows.
 */
import { render, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { SystemVitals } from '../../src/lib/types';
import { figureFor } from '../phase-61d3/homeQueries';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

function vitalsSample(overrides: Partial<SystemVitals> = {}): SystemVitals {
	return {
		summary: {
			memory_total_kilobytes: 16_000_000,
			memory_available_kilobytes: 10_000_000,
			swap_total_kilobytes: 0,
			swap_used_kilobytes: 0,
			memory_cached_kilobytes: 4_000_000,
			memory_free_kilobytes: 2_000_000,
			load_average: [0.52, 0.41, 0.33],
			core_count: 4,
			nr_threads: 742,
		},
		cpu_overall_percent: 42,
		cpu_per_core_percent: [10, 15, 8, 20],
		temperature: { label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null },
		temperatures: [{ label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null }],
		network: null,
		disk_io: null,
		cpu_frequency_ghz: 2.4,
		cpu_model_name: 'Test CPU',
		task_summary: { process_count: 312, top_by_memory: null },
		network_interface: null,
		has_baseline: true,
		...overrides,
	};
}

function respond(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return typeof value === 'function' ? (value as () => unknown)() : Promise.resolve(value);
		}
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(vitalsSample());
			default:
				return Promise.resolve(null);
		}
	});
}

/** Whatever the card currently says, whitespace-normalised. */
function cardText(container: HTMLElement, selector: string): string {
	return (container.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	respond();
});

describe('the CPU card no longer draws per-core rings', () => {
	it('renders no ring-grid markup at all', async () => {
		const { container } = render(HomeView);

		await waitFor(() => expect(cardText(container, 'article[data-metric=cpu]')).toContain('Test CPU'));

		expect(container.querySelector('.core-ring-grid')).toBeNull();
		expect(container.querySelectorAll('.core-ring')).toHaveLength(0);
	});

	it('carries load and tasks among the facts instead', async () => {
		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, 'article[data-metric=cpu] .facts')).toContain('Load average')
		);
	});
});

describe('the telemetry strip', () => {
	it('shows the three load averages to two decimal places', async () => {
		const { container } = render(HomeView);

		await waitFor(() => expect(cardText(container, 'article[data-metric=cpu] .facts')).toContain('0.52'));
		// One "Load" label, the three averages in their usual 1m / 5m / 15m order.
		expect(figureFor(container, 'cpu', 'Load average')).toBe('0.52 0.41 0.33');
	});

	it('shows process count and system thread count together, comma-formatted', async () => {
		const { container } = render(HomeView);

		await waitFor(() => expect(cardText(container, 'article[data-metric=cpu] .facts')).toContain('312'));
		expect(figureFor(container, 'cpu', 'Processes')).toBe('312');
		expect(figureFor(container, 'cpu', 'Threads')).toBe('742');
	});

	it('renders an em-dash, never a fabricated 0.00, when load average has not arrived', async () => {
		respond({
			system_vitals: () =>
				Promise.resolve(
					vitalsSample({
						summary: {
							memory_total_kilobytes: 16_000_000,
							memory_available_kilobytes: 10_000_000,
							swap_total_kilobytes: 0,
							swap_used_kilobytes: 0,
							memory_cached_kilobytes: 4_000_000,
							memory_free_kilobytes: 2_000_000,
							load_average: null as unknown as [number, number, number],
							core_count: 4,
							nr_threads: null,
						},
					})
				),
		});
		const { container } = render(HomeView);

		await waitFor(() => expect(cardText(container, 'article[data-metric=cpu]')).toContain('Test CPU'));
		const strip = cardText(container, 'article[data-metric=cpu] .facts');
		expect(strip).not.toContain('0.00');
		expect(strip).not.toContain('NaN');
		// Three load cells plus the thread count all fall back to the dash.
		expect(figureFor(container, 'cpu', 'Load average')).toBe('— — —');
		expect(figureFor(container, 'cpu', 'Threads')).toBe('—');
	});

	it('renders an em-dash for thread count when nr_threads is unmeasured, without losing task count', async () => {
		respond({
			system_vitals: () =>
				Promise.resolve(
					vitalsSample({
						summary: {
							memory_total_kilobytes: 16_000_000,
							memory_available_kilobytes: 10_000_000,
							swap_total_kilobytes: 0,
							swap_used_kilobytes: 0,
							memory_cached_kilobytes: 4_000_000,
							memory_free_kilobytes: 2_000_000,
							load_average: [0.52, 0.41, 0.33],
							core_count: 4,
							nr_threads: null,
						},
						task_summary: { process_count: 180, top_by_memory: null },
					})
				),
		});
		const { container } = render(HomeView);

		await waitFor(() => expect(cardText(container, 'article[data-metric=cpu] .facts')).toContain('180'));
		expect(figureFor(container, 'cpu', 'Processes')).toBe('180');
		expect(figureFor(container, 'cpu', 'Threads')).toBe('—');
	});
});
