/**
 * Phase 19E — the three metric cards the dashboard was missing: Disk, Updates, Cleanable space.
 *
 * The behaviour worth pinning is not that they render a number. It is that they *decline* to
 * render one until something has actually measured it: a dashboard that fills an unmeasured
 * slot with a zero is telling the user their machine is clean when nobody has looked. So each
 * card is asserted twice — empty before its view has been scanned, and populated after — plus
 * the Disk card's third state, which is "the mount table could not be read" and must not look
 * like "you have no disks".
 *
 * The scan stores are module-level singletons shared with the real app, so every test resets
 * them first; otherwise the second test in a file inherits the first one's scan.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, Filesystem, SystemVitals, UpdateReport } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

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
		nr_threads: 320,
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
	has_baseline: true,
};

function filesystem(overrides: Partial<Filesystem> = {}): Filesystem {
	return {
		source: '/dev/nvme0n1p2',
		mount_point: '/',
		fs_type: 'ext4',
		// Phase 20 moved the three figures into an optional `capacity`: a mount that will not
		// answer `statvfs` is now listed with `null` rather than dropped.
		capacity: {
			total_bytes: 500_000_000_000,
			used_bytes: 300_000_000_000,
			available_bytes: 200_000_000_000,
		},
		medium_label: 'NVMe SSD',
		...overrides,
	};
}

const CLEANUP: CleanupReport = {
	cache: [
		{
			name: 'thumbnails',
			path: '/home/u/.cache/thumbnails',
			size_bytes: 3_000_000,
			original_path: null,
			deleted_at: null,
		},
	],
	trash: [],
	apt_archives: [],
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
			status: 'ready',
		},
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
		reboot_required_by: [],
	},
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
				return Promise.resolve([filesystem()]);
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

/** Whatever the card currently says, whitespace-normalised. */
function cardText(container: HTMLElement, selector: string): string {
	return (container.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('Home Disk card', () => {
	it('reports free space on the filesystem it names, without scanning anything', async () => {
		const { container } = render(HomeView);

		await waitFor(() => expect(cardText(container, 'article[data-metric=disk]')).toContain('free'));
		expect(cardText(container, 'article[data-metric=disk]')).toContain('186.3 GB');
		// The head names the medium and the mount it measured; the type and the fullness are facts.
		expect(cardText(container, 'article[data-metric=disk] .hardware')).toBe('NVMe SSD · mounted at /');
		expect(cardText(container, 'article[data-metric=disk] .facts')).toMatch(/Full\s*60%/);
		expect(cardText(container, 'article[data-metric=disk] .facts')).toMatch(/Filesystem\s*ext4/);
		expect(cardText(container, 'article[data-metric=disk] .inst-title')).toBe('Disk');

		// The card reads the mount table. Walking a directory tree is what the Disk *tab* does,
		// on request — a dashboard card must never start it.
		const commands = invoke.mock.calls.map(([command]) => command);
		expect(commands).toContain('list_filesystems');
		expect(commands).not.toContain('scan_directory');
	});

	it('distinguishes an unreadable mount table from a machine with no filesystems', async () => {
		respond({ list_filesystems: () => Promise.reject(new Error('nope')) });
		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, 'article[data-metric=disk] .card-empty')).toBe('Could not read the mount table.')
		);

		respond({ list_filesystems: [] });
		const second = render(HomeView);
		await waitFor(() =>
			expect(cardText(second.container, 'article[data-metric=disk] .card-empty')).toBe(
				'No ordinary filesystem to report.'
			)
		);
	});
});

/**
 * Phase 64: the cleanup figure is the window's own heading (`.titles h2`), the updates a line
 * under the slab (`.updates h2`). Phase 61C had made both focal figures — each
 * carrying every state the same way. Before that, Phase 31R replaced the Smart Action Hub's `.hub-card` buttons (a headline plus an
 * empty-state paragraph plus a `<dl class="hub-card-detail">` per-source breakdown) with
 * the Command Strip's `.console-pillar` capsules: one `.pillar-main-number` span carries every state —
 * "Scanning…"/"Scan failed"/"Not scanned yet"/the real figure — and the Apt/Snap/Flatpak
 * and Cache/Trash/Apt breakdowns are gone, since that detail now lives on the Cleaner/
 * Updates tabs the capsule navigates to rather than on a one-line dashboard summary.
 */
describe('Home Updates and Cleanable space cards, merged into the Command Strip', () => {
	it('shows "Scanning…" while the automatic scan is in flight, on a cold mount', async () => {
		// Neither promise resolves until the assertion below has already run, so this proves the
		// card renders its pending state rather than skipping straight to the result.
		let releaseCleanup!: (value: CleanupReport) => void;
		let releaseUpdates!: (value: UpdateReport) => void;
		respond({
			scan_cleanup: () => new Promise((resolve) => (releaseCleanup = resolve)),
			scan_updates: () => new Promise((resolve) => (releaseUpdates = resolve)),
		});

		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, '.updates h2')).toBe('Scanning…')
		);
		expect(cardText(container, '.titles h2')).toBe('Scanning…');

		releaseCleanup(CLEANUP);
		releaseUpdates(UPDATES);
		await waitFor(() =>
			expect(cardText(container, '.updates h2')).toBe('1 update pending')
		);
		expect(cardText(container, '.titles h2')).toMatch(/^2\.9 MB can be freed/);
	});

	it('fills in on its own, without Smart Scan being pressed', async () => {
		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, '.updates h2')).toBe('1 update pending')
		);
		expect(cardText(container, '.titles h2')).toMatch(/^2\.9 MB can be freed/);

		// The automatic scan must not have been shortcut through Smart Scan's own sequenced path.
		expect(invoke.mock.calls.filter(([command]) => command === 'scan_updates')).toHaveLength(1);
		expect(invoke.mock.calls.filter(([command]) => command === 'scan_cleanup')).toHaveLength(1);
	});

	it('shows a generic "Scan failed" on the capsule, and never a toast', async () => {
		respond({ scan_updates: () => Promise.reject(new Error('apt is locked')) });
		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, '.updates h2')).toBe('Scan failed')
		);
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('reads a scan another tab already ran, without repeating it', async () => {
		const { container } = render(HomeView);
		await waitFor(() =>
			expect(cardText(container, '.updates h2')).toBe('1 update pending')
		);

		const before = invoke.mock.calls.filter(([command]) => command === 'scan_updates').length;
		const second = render(HomeView);

		await waitFor(() =>
			expect(cardText(second.container, '.updates h2')).toBe('1 update pending')
		);
		expect(invoke.mock.calls.filter(([command]) => command === 'scan_updates')).toHaveLength(before);
	});

	it('Smart Scan still forces a fresh measurement, bypassing the once-per-session cache', async () => {
		const { container, component } = render(HomeView);
		await waitFor(() =>
			expect(cardText(container, '.updates h2')).toBe('1 update pending')
		);

		// Phase 61C: with a result on screen the rescan is the page header's Refresh, which calls
		// the view's exported `rescan()` — the same Smart Scan run the button starts.
		component.rescan();

		await waitFor(() =>
			expect(invoke.mock.calls.filter(([command]) => command === 'scan_updates')).toHaveLength(2)
		);
	});
});
