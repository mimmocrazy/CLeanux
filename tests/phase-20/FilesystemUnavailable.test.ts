/**
 * Phase 20 — a mount whose size could not be read is shown, not hidden.
 *
 * Before this phase `list_filesystems` dropped any mount `statvfs` refused to answer for. That
 * is the worst of the three options: an external disk or a network share simply vanished from
 * the Disk tab, and nothing on screen said a mount had been left out. The other two options are
 * showing a meter at zero — which claims the disk is empty, a thing nobody established — and
 * showing the row with the meter replaced by words. This phase chose the third.
 *
 * So the assertions here are about what is *not* rendered as much as what is: no `role="meter"`
 * for an unmeasured mount, because a meter with no value is a false claim to a screen reader
 * exactly as it is to an eye.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FilesystemBars from '../../src/lib/FilesystemBars.svelte';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { Filesystem, SystemVitals } from '../../src/lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

/** A measured mount: half a terabyte, 76% full. */
function measured(overrides: Partial<Filesystem> = {}): Filesystem {
	return {
		mount_point: '/',
		source: '/dev/nvme0n1p2',
		fs_type: 'ext4',
		capacity: {
			total_bytes: 500_000_000_000,
			available_bytes: 120_000_000_000,
			used_bytes: 380_000_000_000
		},
		medium_label: 'NVMe SSD',
		...overrides
	};
}

/** The mount this phase exists for: real, listed, and silent about its size. */
function unmeasured(overrides: Partial<Filesystem> = {}): Filesystem {
	return {
		mount_point: '/mnt/backup',
		source: 'user@192.0.2.1:/backup',
		fs_type: 'fuse.sshfs',
		capacity: null,
		medium_label: 'Disk',
		...overrides
	};
}

const VITALS: SystemVitals = {
	summary: {
		memory_total_kilobytes: 16_000_000,
		memory_available_kilobytes: 10_000_000,
		swap_total_kilobytes: 0,
		swap_used_kilobytes: 0,
		memory_cached_kilobytes: 4_000_000,
		memory_free_kilobytes: 2_000_000,
		load_average: [0.5, 0.4, 0.3],
		core_count: 4,
		nr_threads: 320
	},
	cpu_overall_percent: 12,
	cpu_per_core_percent: [10, 15, 8, 20],
	temperature: null,
	temperatures: [],
	network: null,
	disk_io: null,
	cpu_frequency_ghz: null,
	cpu_model_name: 'Test CPU',
	task_summary: { process_count: 180, top_by_memory: null },
	network_interface: null,
	has_baseline: true
};

/** Answers `list_filesystems` with `list`, and everything else with a benign default. */
function respond(list: Filesystem[]) {
	invoke.mockImplementation((command: string) => {
		switch (command) {
			case 'list_filesystems':
				return Promise.resolve(list);
			case 'system_vitals':
				return Promise.resolve(VITALS);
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
});

describe('FilesystemBars with a mount that would not report its size', () => {
	it('still lists the mount, so an unreachable share does not silently disappear', () => {
		render(FilesystemBars, { filesystems: [measured(), unmeasured()] });

		expect(screen.getByText('/mnt/backup')).toBeTruthy();
		expect(screen.getByText(/user@192\.0\.2\.1:\/backup/)).toBeTruthy();
	});

	it('says capacity unavailable instead of drawing a bar', () => {
		render(FilesystemBars, { filesystems: [unmeasured()] });

		expect(screen.getByText('capacity unavailable')).toBeTruthy();
		expect(screen.queryByText(/free of/)).toBeNull();
	});

	it('renders no meter for it — a meter with no value would be a claim', () => {
		render(FilesystemBars, { filesystems: [unmeasured()] });

		expect(screen.queryAllByRole('meter')).toHaveLength(0);
	});

	it('keeps the meter for the mounts that did answer', () => {
		render(FilesystemBars, { filesystems: [measured(), unmeasured()] });

		const meters = screen.getAllByRole('meter');
		expect(meters).toHaveLength(1);
		expect(meters[0].getAttribute('aria-valuenow')).toBe('76');
		expect(screen.getByText(/free of/).textContent).toContain('111.8 GB free of 465.7 GB');
	});
});

describe('the Home dashboard Disk card', () => {
	it('headlines the largest filesystem that reported a capacity', async () => {
		// The unmeasured one is nominally "first"; picking it would replace a real answer about
		// the home disk with an empty state.
		respond([
			unmeasured({ mount_point: '/mnt/huge' }),
			measured({
				mount_point: '/home',
				capacity: {
					total_bytes: 200_000_000_000,
					available_bytes: 50_000_000_000,
					used_bytes: 150_000_000_000
				}
			})
		]);

		const { container } = render(HomeView);

		await waitFor(() => expect(cardText(container, 'article[data-metric=disk]')).toContain('free'));
		// Phase 61D.3: the head names the mount the card measured — here the largest that reported
		// a capacity — and the fullness is one of its facts.
		expect(cardText(container, 'article[data-metric=disk] .hardware')).toBe('NVMe SSD · mounted at /home');
		expect(cardText(container, 'article[data-metric=disk] .facts')).toMatch(/Full\s*75%/);
		expect(cardText(container, 'article[data-metric=disk]')).toContain('46.6 GB');
	});

	it('says so in its own words when the mount table was read but nothing could be sized', async () => {
		respond([unmeasured()]);

		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, 'article[data-metric=disk]')).toContain('No filesystem reported its size')
		);

		// Distinct from both older empty states: "no disks" and "could not read the mount table"
		// are different facts about the machine, and this is a third one.
		expect(cardText(container, 'article[data-metric=disk]')).not.toContain('Could not read the mount table');
		expect(cardText(container, 'article[data-metric=disk]')).not.toContain('No ordinary filesystem');
	});

	it('still says the mount table could not be read when the call fails', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'list_filesystems') return Promise.reject(new Error('denied'));
			if (command === 'system_vitals') return Promise.resolve(VITALS);
			return Promise.resolve(null);
		});

		const { container } = render(HomeView);

		await waitFor(() =>
			expect(cardText(container, 'article[data-metric=disk]')).toContain('Could not read the mount table')
		);
	});
});
