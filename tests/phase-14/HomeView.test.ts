/**
 * Phase 14 — the Home dashboard: Smart Scan pillars and live vitals cards.
 *
 * `system_vitals` is polled on an interval owned entirely by `HomeView` itself, so most
 * assertions here wait for the *first* poll (`findBy...`) rather than reaching into the
 * component's internals. The one test that needs a second poll advances real wall-clock
 * time past the poll interval rather than faking timers — this suite has no existing
 * precedent for fake-timer + Testing Library interaction, and a real wait is simple and
 * not flaky, at the cost of a couple of extra seconds.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, SystemVitals, UpdateReport } from '../../src/lib/types';
import { cardText as cell, card, figureFor, hardware, memoryParts } from '../phase-61d3/homeQueries';

/** The focal figures: the cleanup hero and the updates figure. */
function heading(container: HTMLElement, block: 'freed' | 'updates'): string {
	// Phase 64: the cleanup figure heads the window itself.
	return container.querySelector(`${block === 'freed' ? '.titles' : '.updates'} h2`)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const SUMMARY = {
	memory_total_kilobytes: 16_000_000,
	memory_available_kilobytes: 10_000_000,
	swap_total_kilobytes: 2_000_000,
	swap_used_kilobytes: 100_000,
	memory_cached_kilobytes: 4_000_000,
	memory_free_kilobytes: 2_000_000,
	load_average: [0.5, 0.4, 0.3] as [number, number, number],
	core_count: 4,
	nr_threads: 320,
};

function vitalsSample(overrides: Partial<SystemVitals> = {}): SystemVitals {
	return {
		summary: SUMMARY,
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
		...overrides,
	};
}

function cleanupItem(name: string, sizeBytes: number) {
	return { name, path: `/tmp/${name}`, size_bytes: sizeBytes, original_path: null, deleted_at: null };
}

const CLEANUP_REPORT: CleanupReport = {
	cache: [cleanupItem('thumbnails', 1_048_576)],
	trash: [cleanupItem('old-file.txt', 2_097_152)],
	apt_archives: [],
};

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
		reboot_required_by: [],
	},
};

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function respond(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return typeof value === 'function' ? value() : Promise.resolve(value);
		}
		switch (command) {
			case 'system_vitals':
				return Promise.resolve(vitalsSample());
			case 'scan_cleanup':
				return Promise.resolve(CLEANUP_REPORT);
			case 'scan_updates':
				return Promise.resolve(EMPTY_UPDATE_REPORT);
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

afterEach(() => {
	vi.useRealTimers();
});

describe('HomeView vitals cards', () => {
	it('shows the CPU headline and temperature once vitals arrive', async () => {
		const { container } = render(HomeView);

		expect(await screen.findByText('42%')).toBeInTheDocument();
		// The model is named in the head; the clock, the package and the cores are facts under it.
		expect(hardware(container, 'cpu')).toBe('Test CPU');
		expect(figureFor(container, 'cpu', 'Speed')).toBe('2.4 GHz');
		expect(figureFor(container, 'cpu', 'Package')).toBe('54°C');
		expect(figureFor(container, 'cpu', '4 Cores')).toBe('busiest 20%');
	});

	it('drops the temperature badge (but keeps the model name and core count) when no thermal zone was readable', async () => {
		respond({ system_vitals: () => Promise.resolve(vitalsSample({ temperature: null })) });
		const { container } = render(HomeView);

		await screen.findByText('42%');
		expect(hardware(container, 'cpu')).toBe('Test CPU');
		expect(figureFor(container, 'cpu', 'Speed')).toBe('2.4 GHz');
		// No thermal zone, no invented reading: the slot says it was not measured.
		expect(figureFor(container, 'cpu', 'Package')).toBe('—');
		expect(figureFor(container, 'cpu', '4 Cores')).toBe('busiest 20%');
	});

	it('shows the In use/Cache/Available memory figures', async () => {
		const { container } = render(HomeView);

		// 16_000_000 total kB - 10_000_000 available kB = 6_000_000 kB in use.
		await waitFor(() => expect(container.querySelector("[data-metric='memory'] .reading")?.textContent).toMatch(/5\.7\s*GB/));
		expect(figureFor(container, 'memory', 'Available')).toBe('9.5 GB');
		// The cache is available (10 M kB) minus free (2 M kB) = 8 M kB, so the three add up.
		expect(memoryParts(container)).toEqual({ 'In use': '5.7 GB 38%', Cache: '7.6 GB', Free: '1.9 GB' });
	});

	it('shows a "Measuring…" placeholder before the first CPU baseline exists', async () => {
		respond({
			system_vitals: () =>
				Promise.resolve(vitalsSample({ cpu_overall_percent: null, cpu_per_core_percent: [], has_baseline: false })),
		});
		render(HomeView);

		expect(await screen.findByText(/Measuring…/)).toBeInTheDocument();
	});

	it('shows live network rates plus a running session total', async () => {
		const { container } = render(HomeView);

		// The download rate is the reading; the upload and the running totals are facts under it.
		await waitFor(() => expect(cell(container, 'network')).toContain('2.0 kB/s down'));
		expect(figureFor(container, 'network', 'Upload')).toBe('1.5 kB/s');
		await waitFor(() => expect(figureFor(container, 'network', 'Downloaded')).toMatch(/^\d/));
		expect(card(container, 'network')?.querySelector('dl.facts')).toHaveAttribute('title', 'Totals count from when you opened Home');
	});
});

describe('HomeView Smart Scan', () => {
	it('shows the two scan-driven hub cards mid-scan on mount; RAM Page Cache needs no scan to have a figure', async () => {
		// Held open deliberately: the auto-scan `ensureScanned` fires in `onMount` and sets
		// the shared store's `pending` synchronously, before the mocked `scan_cleanup`/
		// `scan_updates` calls in the rest of this file ever get a chance to resolve — so a
		// default (immediately-resolving) mock can never actually catch this card at "Not
		// scanned yet" the way a naive read of "before a scan" might suggest.
		const cleanupCall = deferred<CleanupReport>();
		const updatesCall = deferred<UpdateReport>();
		respond({ scan_cleanup: () => cleanupCall.promise, scan_updates: () => updatesCall.promise });

		const { container } = render(HomeView);
		await screen.findByText('42%'); // wait for the vitals poll so nothing is still settling

		// The cleanup and updates figures wait on a scan. The page cache reads the vitals poll
		// already in flight, so it never shows this placeholder at all.
		expect(screen.getAllByText('Scanning…')).toHaveLength(2);
		// The cache is one of the parts of Memory, beside its "Drop cache…" verb, and it is there
		// before either scan has answered.
		expect(figureFor(container, 'memory', 'Cache')).toBe('7.6 GB');
		expect(cell(container, 'memory')).toMatch(/Drop cache…/);
	});

	it('runs Smart Scan, each of the two scan-driven cards showing its own result', async () => {
		const cleanupCall = deferred<CleanupReport>();
		const updatesCall = deferred<UpdateReport>();
		respond({
			scan_cleanup: () => cleanupCall.promise,
			scan_updates: () => updatesCall.promise,
		});

		const { container } = render(HomeView);
		await screen.findByText('42%');

		await fireEvent.click(screen.getByRole('button', { name: /Run Smart Scan/ }));
		expect(screen.getByRole('button', { name: /Stop/ })).toBeInTheDocument();

		cleanupCall.resolve(CLEANUP_REPORT);
		// 1_048_576 + 2_097_152 bytes = 3_145_728 bytes = 3.0 MB. Phase 61C: the hero shows it the
		// moment the cleanup half lands, while Smart Scan — still "Stop" — checks for updates.
		await waitFor(() => expect(heading(container, 'freed')).toBe('3.0 MB can be freed'));
		expect(heading(container, 'updates')).toBe('Scanning…');
		expect(screen.getByRole('button', { name: /Stop/ })).toBeInTheDocument();

		updatesCall.resolve(EMPTY_UPDATE_REPORT);
		await waitFor(() => expect(heading(container, 'updates')).toBe('0 updates pending'));

		// Phase 61C (user decision): once there is a result, the focal verb is reviewing it — a
		// rescan lives in the page header's Refresh.
		await waitFor(() => expect(screen.getByRole('button', { name: 'Review 3.0 MB…' })).toBeInTheDocument());
		expect(screen.queryByRole('button', { name: /Stop|Run Smart Scan/ })).not.toBeInTheDocument();
	});

	it('reports a failed card without stopping the rest of the sequence', async () => {
		respond({ scan_cleanup: () => Promise.reject('permission denied') });

		const { container } = render(HomeView);
		await screen.findByText('42%');

		await fireEvent.click(screen.getByRole('button', { name: /Run Smart Scan/ }));

		expect(await screen.findByText('Scan failed')).toBeInTheDocument();
		await waitFor(() => expect(heading(container, 'updates')).toBe('0 updates pending'));
	});

	it('stops after the in-flight card instead of starting the next one', async () => {
		const cleanupCall = deferred<CleanupReport>();
		// scan_updates never resolves here — not to simulate a slow call, but so its call
		// count stays legible: the automatic on-mount auto-scan (Phase 23A) issues its own
		// `scan_updates` call the instant the component mounts, before Smart Scan is ever
		// clicked, so that call must not be mistaken for one Smart Scan's own sequence made.
		respond({ scan_cleanup: () => cleanupCall.promise, scan_updates: () => new Promise(() => {}) });

		const { container } = render(HomeView);
		await screen.findByText('42%');

		await fireEvent.click(screen.getByRole('button', { name: /Run Smart Scan/ }));
		await fireEvent.click(screen.getByRole('button', { name: /Stop/ }));

		cleanupCall.resolve(CLEANUP_REPORT);
		await waitFor(() => expect(heading(container, 'freed')).toBe('3.0 MB can be freed'));

		// Cancellation is only checked *between* cards: the in-flight cleanup call still
		// finishes, but Smart Scan's own sequence must never reach Updates — only the one
		// call the automatic auto-scan already made on mount.
		expect(invoke.mock.calls.filter(([command]) => command === 'scan_updates')).toHaveLength(1);
		expect(heading(container, 'updates')).toBe('Scanning…');
		// Phase 61C (user decision): once there is a result, the focal verb is reviewing it — a
		// rescan lives in the page header's Refresh.
		await waitFor(() => expect(screen.getByRole('button', { name: 'Review 3.0 MB…' })).toBeInTheDocument());
		expect(screen.queryByRole('button', { name: /Stop|Run Smart Scan/ })).not.toBeInTheDocument();
	});
});

describe('HomeView across two polls', () => {
	it('extends the CPU history graph with a new sample on the next tick', async () => {
		let call = 0;
		respond({
			system_vitals: () => {
				call += 1;
				return Promise.resolve(vitalsSample({ cpu_overall_percent: call === 1 ? 10 : 90 }));
			},
		});

		// `pollMs` is a prop as of 22B, defaulting to five seconds. Both queries read the
		// headline directly rather than a bare text match, since "10%"/"90%" are not unique
		// once the per-core equalizer and its tooltips are on the page.
		const { container } = render(HomeView, { props: { pollMs: 50 } });
		const headline = () => container.querySelector("[data-metric='cpu'] .reading-value")?.textContent;
		const trace = () => container.querySelector("[data-metric='cpu'] .plot svg")?.innerHTML;
		await waitFor(() => expect(headline()).toBe('10%'));
		const firstPoints = trace();

		await waitFor(() => expect(headline()).toBe('90%'), { timeout: 3000 });
		const secondPoints = trace();

		expect(secondPoints).not.toBe(firstPoints);
	});
});
