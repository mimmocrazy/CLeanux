/**
 * Phase 24B — the Home Dashboard Revolution: a 2-Hero layout (CPU, Memory) over a 4-card
 * satellite row (Network, Disk, Updates, Cleanable space), each card permanently carrying its
 * own identity hue. The specifics that moved during the rewrite and are not already pinned by
 * an updated pre-existing test:
 *
 * - the Disk card now prefers `/` over `/home` (the fallback used to run the other way);
 * - swap moved into the Memory card's header-aside as text, not a bar, and disappears at zero;
 * - the CPU card's clock speed renders, or hides cleanly when unreadable (beside the headline
 *   until Phase 61C, which moved it onto the detail line under it);
 * - "N Cores" is singular exactly once, at a single logical core;
 * - the Updates and Cleanable space badges track their scan store's real state rather than a
 *   bespoke state machine.
 *
 * `tests/phase-23b/Home.test.ts` covers the per-core equalizer and the fixed-hue headlines;
 * `tests/phase-14`, `phase-19e`, `phase-20`, `phase-21a` and `phase-22b` cover everything else
 * that already existed and was only restyled.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, Filesystem, SystemVitals, UpdateReport } from '../../src/lib/types';
import { figureFor } from '../phase-61d3/homeQueries';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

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

function respond(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return typeof value === 'function' ? (value as () => unknown)() : Promise.resolve(value);
		}
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(BASE_VITALS);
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

/** Whatever the card currently says, whitespace-normalised. */
function cardText(container: HTMLElement, selector: string): string {
	return (container.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	respond();
});

describe('the Disk card prefers root', () => {
	it('picks / over /home when both are listed, reversing the pre-24B fallback order', async () => {
		respond({
			list_filesystems: () =>
				Promise.resolve([
					filesystem({
						mount_point: '/home',
						capacity: {
							total_bytes: 1_000_000_000_000,
							used_bytes: 100_000_000_000,
							available_bytes: 900_000_000_000
						}
					}),
					filesystem({ mount_point: '/' })
				])
		});
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() => expect(cardText(container, 'article[data-metric=disk]')).toContain('free'));
		// Root's own free figure (200 GB available), not /home's (900 GB). Phase 61D.3 names the
		// mount in the head on every card, root included, so the head says which one it measured.
		expect(cardText(container, 'article[data-metric=disk]')).toContain('186.3 GB');
		expect(cardText(container, 'article[data-metric=disk] .hardware')).toBe('NVMe SSD · mounted at /');
	});

	it('still falls back to /home when root was not listed at all', async () => {
		respond({
			list_filesystems: () => Promise.resolve([filesystem({ mount_point: '/home' })])
		});
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() => expect(cardText(container, 'article[data-metric=disk]')).toContain('free'));
		// Phase 61D.3: the head names the mount the figures came from.
		expect(cardText(container, 'article[data-metric=disk] .hardware')).toMatch(/mounted at \/home$/);
	});
});

describe('swap in the Memory cell', () => {
	it('shows swap as "used of total" once swap is provisioned', async () => {
		respond({
			system_vitals: () =>
				Promise.resolve({
					...BASE_VITALS,
					summary: {
						...BASE_VITALS.summary,
						swap_total_kilobytes: 2_000_000,
						swap_used_kilobytes: 500_000
					}
				})
		});
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() => expect(cardText(container, 'article[data-metric=memory]')).toContain('Swap'));
		// 500_000 kB / 1024 = 488.28 MB, rounded; 2_000_000 kB / 1024 / 1024 = 1.9 GB.
		expect(figureFor(container, 'memory', 'Swap')).toBe('488 MB of 1.9 GB');
	});

	it('says "None" on a machine with no swap provisioned, never a fabricated "0 B of 0 B"', async () => {
		// Phase 61D.3: every card carries three stats, so the swap slot stays and says what is true
		// of it — there is no swap — rather than disappearing or reading as an empty swap.
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() => expect(container.querySelector('article[data-metric=memory] .reading-value')).not.toBeNull());
		await waitFor(() => expect(figureFor(container, 'memory', 'Swap')).toBe('None'));
		expect(cardText(container, 'article[data-metric=memory]')).not.toMatch(/0 B of/);
	});
});

describe('the CPU clock speed', () => {
	it('renders as a side value when the backend read one', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() => expect(figureFor(container, 'cpu', 'Speed')).toBe('2.4 GHz'));
	});

	it('reads as not measured, never a made-up clock, when neither cpufreq nor cpuinfo was readable', async () => {
		// Phase 61D.3: the Speed slot is part of every CPU card, so an unread clock is a dash in it.
		respond({ system_vitals: () => Promise.resolve({ ...BASE_VITALS, cpu_frequency_ghz: null }) });
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() => expect(container.querySelector('article[data-metric=cpu] .reading-value')).not.toBeNull());
		expect(figureFor(container, 'cpu', 'Speed')).toBe('—');
		expect(cardText(container, 'article[data-metric=cpu]')).not.toMatch(/GHz/);
	});
});

describe('the core count label', () => {
	it('says "N Cores" for more than one logical core', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		// The count labels the busiest core's figure.
		await waitFor(() => expect(figureFor(container, 'cpu', '4 Cores')).toMatch(/^busiest \d+%$/));
	});

	it('says "1 Core", singular, on a single-core machine', async () => {
		respond({
			system_vitals: () =>
				Promise.resolve({
					...BASE_VITALS,
					summary: { ...BASE_VITALS.summary, core_count: 1 },
					cpu_per_core_percent: [10]
				})
		});
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() => expect(figureFor(container, 'cpu', '1 Core')).toBe('busiest 10%'));
		expect(cardText(container, 'article[data-metric=cpu]')).not.toContain('1 Cores');
	});
});

describe('the cleanup and updates focal figures track real scan state', () => {
	// Phase 61C: the Command Strip capsules became the Home focal — "X can be freed" and "N
	// updates pending" — but the states they move through are the same honest ones.
	// Phase 31H merged these into the Smart Action Hub, replacing the old `Badge` component
	// (Scanning…/Error/Up to date/Clean/Ready) with the card's own inline empty-state text plus,
	// once a result exists, the real headline figure — a status word and a number telling the
	// same story twice is what the merge removed. Phase 31R then folded the hub's separate
	// headline/empty-state elements into the Command Strip's single `.pillar-main-number` span, and dropped
	// the per-card failure tooltip (the capsule now just says "Scan failed", same as any other
	// state, with the real reason visible only on the tab it navigates to).
	it('shows "Scanning…" on both cards while the automatic scan is in flight', async () => {
		respond({
			scan_updates: () => new Promise(() => {}),
			scan_cleanup: () => new Promise(() => {})
		});
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() =>
			expect(
				cardText(container, ".updates h2")
			).toBe('Scanning…')
		);
		expect(cardText(container, ".titles h2")).toBe(
			'Scanning…'
		);
	});

	it('shows a generic "Scan failed" when a scan errors', async () => {
		respond({ scan_updates: () => Promise.reject(new Error('apt is locked')) });
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() =>
			expect(cardText(container, ".updates h2")).toBe(
				'Scan failed'
			)
		);
	});

	it('shows "0 updates"/"0 B" plainly when a scan finds nothing, not a special zero-state badge', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() =>
			expect(
				cardText(container, ".updates h2")
			).toBe('0 updates pending')
		);
		expect(cardText(container, ".titles h2")).toBe('0 B can be freed');
	});

	it('shows the real count once a scan finds something to act on', async () => {
		respond({
			scan_updates: () =>
				Promise.resolve({
					...EMPTY_UPDATE_REPORT,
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
					]
				})
		});
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await waitFor(() =>
			expect(
				cardText(container, ".updates h2")
			).toBe('1 update pending')
		);
	});
});

describe('Network carries no disk I/O', () => {
	it('never mentions a disk read or write rate on the Network card', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await waitFor(() => expect(container.querySelector('article[data-metric=network] .reading-value')).not.toBeNull());
		// The fixture's disk_io rates (4.0 kB/s read) must not leak onto the card that used to
		// show them.
		expect(cardText(container, 'article[data-metric=network]')).not.toMatch(/4\.0 kB\/s/);
	});
});

describe('the Sensors card is gone', () => {
	it('renders no element with a "sensors" metric anywhere on Home', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await screen.findByText('42%');
		expect(container.querySelector("[data-metric='sensors']")).toBeNull();
		expect(container.querySelector('.sensors-card')).toBeNull();
	});
});
