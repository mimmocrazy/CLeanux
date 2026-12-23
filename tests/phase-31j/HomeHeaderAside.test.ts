/**
 * Phase 31J — the four hardware cards' `.header-aside` gains a real hardware name: CPU model,
 * "RAM" (no DDR generation — never obtainable without root, see the phase plan), disk medium,
 * and network interface name/type ("Wi-Fi"/"Ethernet", no generation number — see the plan for
 * why neither generation figure is fabricated). Every assertion here is the exact rendered
 * string, so a stray or missing separator is caught the same way the pre-existing Disk-card
 * tests in `tests/phase-19e` and `tests/phase-20` already catch one.
 *
 * Phase 61C split each cell's old aside in two: the hardware name sits quietly at the right of
 * the label row (`.hardware`), and the detail line under the figure keeps only the readings. The
 * strings are still asserted exactly, each in its new place.
 *
 * Phase 61D.3 gave every card the same anatomy: the hardware line under the card's name in its
 * head, two side values beside the figure, and three stats at the foot. The readings each moved
 * to their own labelled slot, and are asserted there, still exactly.
 */
import { render, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { Filesystem, SystemVitals } from '../../src/lib/types';
import { figureFor } from '../phase-61d3/homeQueries';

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
			nr_threads: 320,
		},
		cpu_overall_percent: 42,
		cpu_per_core_percent: [10, 15, 8, 20],
		temperature: { label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null },
		temperatures: [{ label: 'x86_pkg_temp', celsius: 54.3, ceiling_millicelsius: null }],
		network: { down_bytes_per_second: 2048, up_bytes_per_second: 1536, interval_seconds: 1.5 },
		disk_io: { read_bytes_per_second: 4096, write_bytes_per_second: 512, interval_seconds: 1.5 },
		cpu_frequency_ghz: 2.4,
		cpu_model_name: 'Intel(R) Core(TM) i7-13700H',
		task_summary: { process_count: 180, top_by_memory: null },
		network_interface: null,
		has_baseline: true,
		...overrides,
	};
}

function filesystem(overrides: Partial<Filesystem> = {}): Filesystem {
	return {
		source: '/dev/nvme0n1p2',
		mount_point: '/',
		fs_type: 'ext4',
		capacity: {
			total_bytes: 500_000_000_000,
			used_bytes: 300_000_000_000,
			available_bytes: 200_000_000_000,
		},
		medium_label: 'NVMe SSD',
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
			case 'list_filesystems':
				return Promise.resolve([filesystem()]);
			default:
				return Promise.resolve(null);
		}
	});
}

function cardText(container: HTMLElement, selector: string): string {
	return (container.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	respond();
});

describe('CPU header-aside', () => {
	it('names the model in the head, the clock, the package and the cores under it', async () => {
		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, 'article[data-metric=cpu] .hardware')).toBe('Intel(R) Core(TM) i7-13700H')
		);
		expect(figureFor(container, 'cpu', 'Speed')).toBe('2.4 GHz');
		expect(figureFor(container, 'cpu', 'Package')).toBe('54°C');
		expect(figureFor(container, 'cpu', '4 Cores')).toMatch(/^busiest \d+%$/);
	});

	it('omits the model segment and its separator when the kernel reports no model name', async () => {
		respond({ system_vitals: () => Promise.resolve(vitalsSample({ cpu_model_name: null })) });
		const { container } = render(HomeView);

		await waitFor(() => expect(figureFor(container, 'cpu', '4 Cores')).toMatch(/^busiest/));
		// The line keeps its place, so the four readings stay level, and says nothing.
		expect(cardText(container, 'article[data-metric=cpu] .hardware')).toBe('');
		expect(figureFor(container, 'cpu', 'Speed')).toBe('2.4 GHz');
		expect(figureFor(container, 'cpu', 'Package')).toBe('54°C');
	});
});

describe('Memory header-aside', () => {
	it('reads the total in the head, the share, what is available and swap under it, no DDR generation', async () => {
		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, 'article[data-metric=memory] .hardware')).toBe('15.3 GB usable by the system')
		);
		expect(figureFor(container, 'memory', 'In use')).toBe('5.7 GB 38%');
		expect(figureFor(container, 'memory', 'Available')).toBe('9.5 GB');
		expect(figureFor(container, 'memory', 'Swap')).toBe('488 MB of 1.9 GB');
		expect(cardText(container, 'article[data-metric=memory]')).not.toMatch(/DDR\d/);
	});

	it('says "None" for swap when the machine has no swap configured', async () => {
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
							load_average: [0.5, 0.4, 0.3],
							core_count: 4,
							nr_threads: 320,
						},
					})
				),
		});
		const { container } = render(HomeView);

		await waitFor(() => expect(figureFor(container, 'memory', 'Swap')).toBe('None'));
	});
});

describe('Disk header-aside', () => {
	it('names the medium and the root mount in the head, the filesystem type under it', async () => {
		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, 'article[data-metric=disk] .hardware')).toBe('NVMe SSD · mounted at /')
		);
		expect(figureFor(container, 'disk', 'Full')).toBe('60%');
		expect(figureFor(container, 'disk', 'Total')).toBe('465.7 GB');
		expect(figureFor(container, 'disk', 'Filesystem')).toBe('ext4');
	});

	it('names a non-root mount the same way', async () => {
		respond({
			list_filesystems: () => Promise.resolve([filesystem({ mount_point: '/home', medium_label: 'HDD' })]),
		});
		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, 'article[data-metric=disk] .hardware')).toBe('HDD · mounted at /home')
		);
		expect(figureFor(container, 'disk', 'Full')).toBe('60%');
	});
});

describe('Network header-aside', () => {
	it('reads "Wi-Fi · iface" with no generation number appended, upload and peak under it', async () => {
		respond({
			system_vitals: () =>
				Promise.resolve(
					vitalsSample({ network_interface: { name: 'wlp0s20f3', kind: 'wifi' } })
				),
		});
		const { container } = render(HomeView);

		await waitFor(() => expect(cardText(container, 'article[data-metric=network] .hardware')).toBe('Wi-Fi · wlp0s20f3'));
		expect(figureFor(container, 'network', 'Upload')).toBe('1.5 kB/s');
		expect(figureFor(container, 'network', 'Peak down')).toBe('2.0 kB/s');
	});

	it('reads "Ethernet · iface" for a wired interface', async () => {
		respond({
			system_vitals: () =>
				Promise.resolve(vitalsSample({ network_interface: { name: 'eth0', kind: 'ethernet' } })),
		});
		const { container } = render(HomeView);

		await waitFor(() => expect(cardText(container, 'article[data-metric=network] .hardware')).toBe('Ethernet · eth0'));
		expect(figureFor(container, 'network', 'Upload')).toBe('1.5 kB/s');
		expect(figureFor(container, 'network', 'Peak down')).toBe('2.0 kB/s');
	});

	it('omits the type label for a link that is neither Wi-Fi nor Ethernet, keeping the interface name', async () => {
		respond({
			system_vitals: () =>
				Promise.resolve(vitalsSample({ network_interface: { name: 'tailscale0', kind: 'other' } })),
		});
		const { container } = render(HomeView);

		await waitFor(() => expect(cardText(container, 'article[data-metric=network] .hardware')).toBe('tailscale0'));
		expect(figureFor(container, 'network', 'Upload')).toBe('1.5 kB/s');
	});

	it('drops the interface segment when no interface has moved a byte and there is no history', async () => {
		respond({ system_vitals: () => Promise.resolve(vitalsSample({ network_interface: null })) });
		const { container } = render(HomeView);

		await waitFor(() => expect(figureFor(container, 'network', 'Peak down')).toBe('2.0 kB/s'));
		expect(figureFor(container, 'network', 'Upload')).toBe('1.5 kB/s');
		expect(cardText(container, 'article[data-metric=network] .hardware')).toBe('');
	});
});
