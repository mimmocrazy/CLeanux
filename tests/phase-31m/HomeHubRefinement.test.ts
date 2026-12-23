/**
 * Phase 31M — a visual-refinement pass over the Smart Action Hub and the hardware cards below
 * it, plus the tri-state Select-All controls this phase adds elsewhere. This file covers the
 * Home-page half:
 *
 * 1. The three hub cards align at the same horizontal height (`reclaimable page cache` moves
 *    below its bar, matching Cleanable Space and System Updates), RAM Page Cache drops its `~`,
 *    the Cleanable Space/System Updates legends grow colour swatches the way Memory/Disk's
 *    already have, and the redundant "Open Cleaner >"/"Open Updates >"/"Clear Cache >" links are
 *    gone.
 * 2. The Smart Scan button's `--color-scan-accent` token is pure white, and its glow is carried
 *    entirely by `filter: drop-shadow` — never a second `box-shadow` layer, which would violate
 *    `tests/phase-19a/tokens.test.ts`'s `RING_SHADOW` gate.
 * 3. Memory's Available and Disk's Total tracks are no longer literal grey.
 *
 * `tests/phase-19e`, `phase-21a`, `phase-22b`, `phase-23a`, `phase-24b` and `phase-31h` already
 * cover the hub cards' figures, navigation and colour-by-category; this file only covers what
 * Phase 31M changed.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, Filesystem, SystemVitals, UpdateReport } from '../../src/lib/types';
import { figureFor } from '../phase-61d3/homeQueries';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const STYLE = readFileSync(join(process.cwd(), 'src/lib/HomeView.svelte'), 'utf8');
const TOKENS = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');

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

const CLEANUP: CleanupReport = {
	cache: [
		{
			name: 'thumbnails',
			path: '/home/u/.cache/thumbnails',
			size_bytes: 3_000_000,
			original_path: null,
			deleted_at: null
		}
	],
	trash: [
		{
			name: 'old.log',
			path: '/home/u/.local/share/Trash/files/old.log',
			size_bytes: 1_000_000,
			original_path: '/home/u/old.log',
			deleted_at: null
		}
	],
	apt_archives: [
		{
			name: 'curl_8.0.deb',
			path: '/var/cache/apt/archives/curl_8.0.deb',
			size_bytes: 500_000,
			original_path: null,
			deleted_at: null
		}
	]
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
			status: 'ready'
		}
	],
	apt_available: true,
	snaps: [
		{
			name: 'core22',
			version: '2.0',
			revision: '2',
			size: '270MB',
			publisher: 'canonical',
			notes: ''
		}
	],
	snap_available: true,
	snap_schedule: { timer: null, last: null, next: null },
	flatpaks: [
		{ reference: 'org.example.App', version: '1.1', branch: 'stable', installation: 'user' }
	],
	flatpak_available: true,
	context: {
		index_age_seconds: null,
		unattended_upgrades: false,
		reboot_required: false,
		reboot_required_by: []
	}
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
			case 'scan_updates':
				return Promise.resolve(UPDATES);
			case 'scan_cleanup':
				return Promise.resolve(CLEANUP);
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

// Superseded by Phase 31R: the Command Strip redesign collapsed the hub card entirely — bar,
// `.hub-card-sub`, legend swatches and all — into one `.pillar-main-number` line per capsule, so the
// alignment concerns this describe block pinned (headline-above-bar-above-sub ordering, the
// tilde, the swatch legend, the redundant CTA links) no longer have anything to apply to. RAM
// Page Cache's figure is asserted afresh, since dropping the tilde is still true of the current
// markup and worth keeping pinned.
describe('Smart Action Hub — alignment and cleanup (Phase 31M)', () => {
	it('drops the tilde from RAM Page Cache — plain "X.X GB", not "~X.X GB"', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		// The page cache is one of the facts of Memory, beside "Drop cache…".
		expect(figureFor(container, 'memory', 'Cache')).toMatch(/^\d+(\.\d+)? (kB|MB|GB)$/);
	});
});

describe('Run Smart Scan button — white satin glow (Phase 31M)', () => {
	// Phase 61A: "pure white" was right only on the night canvas — on paper the ring and label
	// vanished, white on white. The accent is now the ink role, which is near-white on night (the
	// look this test protected) and near-black on paper; the label on its fill is the canvas role.
	it('resolves --color-scan-accent to the ink role and its label to the canvas role', () => {
		expect(TOKENS).toMatch(/--color-scan-accent:\s*var\(--color-ink\);/);
		expect(TOKENS).toMatch(/--color-scan-accent-ink:\s*var\(--color-canvas\);/);
	});

	it('carries its glow entirely through filter, never a second box-shadow layer', () => {
		const button = STYLE.slice(STYLE.indexOf('.animated-button {'), STYLE.indexOf('.export-button'));

		// Every box-shadow in this block must still be the exact one-layer ring shape
		// `tests/phase-19a/tokens.test.ts` pins — this test fails loudly if a future edit adds a
		// second, comma-separated shadow layer instead of using filter.
		const shadows = [...button.matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1].trim());
		expect(shadows.length).toBeGreaterThan(0);
		for (const value of shadows) {
			expect(value).toMatch(/^0 0 0 \d+px (var\(--color-scan-accent\)|transparent)$/);
		}

		// The glow itself lives in `filter`, at every phase named in the request.
		expect(button).toMatch(/\.animated-button \{[^}]*filter:\s*drop-shadow\(/);
		expect(button).toMatch(/\.animated-button:hover \{[^}]*filter:\s*drop-shadow\(/);
		expect(button).toMatch(/\.animated-button:active \{[^}]*filter:\s*drop-shadow\(/);
	});

	it('pulses the glow while scanning, via a class toggle rather than a second box-shadow', async () => {
		expect(STYLE).toMatch(/\.animated-button\.scanning\s*\{\s*animation:\s*satin-pulse/);
		expect(STYLE).toMatch(/@keyframes satin-pulse\s*\{/);

		respond({
			scan_updates: () =>
				new Promise(() => {
					/* never resolves — keeps the button in its scanning state */
				})
		});
		const { container, component } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		// Phase 61C: once the automatic scan has a result the focal shows "Review X…", and a
		// rescan comes from the header's Refresh — which calls this same export.
		component.rescan();

		await waitFor(() => expect(container.querySelector('.animated-button.scanning')).toBeTruthy());
	});

	it('is silent under reduced motion — the pulse animation, like every other transition on this button, turns off', () => {
		const reducedBlock = STYLE.slice(STYLE.indexOf('@media (prefers-reduced-motion: reduce)'));
		// The original fixed selector list stays intact...
		expect(reducedBlock).toMatch(
			/\.animated-button,\s*\n\t\t\.animated-button svg,\s*\n\t\t\.animated-button \.circle,\s*\n\t\t\.animated-button \.text,/
		);
		// ...and the new scanning-pulse rule is silenced alongside it, not left running.
		expect(reducedBlock).toMatch(/\.animated-button\.scanning\s*\{\s*animation:\s*none;/);
	});
});

