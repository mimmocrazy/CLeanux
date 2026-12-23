/**
 * Phase 61C — Cleaner: one selection, one bar, one preview.
 *
 * The accordion cards with a "Clean Safe" and a "Clean Selected" each became one grouped, ruled
 * list per sub-tab and a single selection bar shared by all four scanned sub-tabs. What has to
 * hold is what made the old flow honest, now across categories:
 *
 * - the bar says how many items and how much is selected, of how much was found;
 * - "Delete…" asks for a preview of everything selected, grouped by category — it deletes nothing;
 * - the categories that ask for a password are listed and run last, and the preview says so;
 * - each category is its own request: a refused one is reported as that category's failure,
 *   and only what the backend confirmed leaves the selection;
 * - "Select all safe" only selects — the preview is still the only way on;
 * - the header carries each sub-tab's figures and its refresh, and the Large Files threshold,
 *   which re-reads the list as soon as it changes;
 * - a failed first scan is the page, with "Try again", never an empty list.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
	cacheLineFor,
	deleteOrder,
	devLineFor,
	largeFilesLineFor,
	leftoversLineFor,
	needsAuthentication,
	type CleanupGroup
} from '../../src/lib/cleanerItems';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { CleanupReport, DevCacheItem, LargeFileItem, LeftoverItem } from '../../src/lib/types';
import { item } from './fixtures';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		minimize: vi.fn(),
		toggleMaximize: vi.fn(),
		close: vi.fn(),
		isMaximized: vi.fn().mockResolvedValue(false),
		onResized: vi.fn().mockResolvedValue(vi.fn())
	})
}));

const CleanupView = (await import('../../src/lib/CleanupView.svelte')).default;
const CleanupConfirmDialog = (await import('../../src/lib/CleanupConfirmDialog.svelte')).default;
const { cleanupOrchestration } = await import('../../src/lib/stores/cleanupOrchestration.svelte');
const { toasts } = await import('../../src/lib/toasts.svelte');
const App = (await import('../../src/App.svelte')).default;

const MB = 1024 * 1024;
const GB = 1024 * MB;

function devItem(name: string, sizeBytes: number): DevCacheItem {
	return { ecosystem: 'node', scope: 'project', name, path: `/tmp/cleanux-fixture/dev/${name}`, size_bytes: sizeBytes, modified_unix: null };
}

function leftover(name: string, sizeBytes: number): LeftoverItem {
	return { source: 'snap', name, path: `/tmp/cleanux-fixture/snap/${name}`, size_bytes: sizeBytes, modified_unix: null };
}

function largeFile(name: string, sizeBytes: number): LargeFileItem {
	return { folder: 'download', name, path: `/tmp/cleanux-fixture/big/${name}`, size_bytes: sizeBytes, modified_unix: null };
}

const REPORT: CleanupReport = {
	cache: [item('thumbnails', 1 * MB), item('fontconfig', 3 * MB)],
	trash: [item('old.txt', 2 * MB)],
	apt_archives: [item('pkg.deb', 4 * MB)]
};

function viewProps(overrides: Record<string, unknown> = {}) {
	return {
		section: 'cache' as const,
		report: REPORT,
		loading: false,
		onScan: vi.fn(),
		onRequestDelete: vi.fn(),
		devCacheReport: { rust: [], node: [devItem('node_modules', 5 * MB)], python: [] },
		devCacheLoading: false,
		onScanDevCaches: vi.fn(),
		leftoversReport: null,
		leftoversLoading: false,
		onScanLeftovers: vi.fn(),
		largeFilesReport: null,
		largeFilesLoading: false,
		onScanLargeFiles: vi.fn(),
		minSizeBytes: 100 * MB,
		...overrides
	};
}

beforeEach(() => {
	invoke.mockReset();
	toasts.toasts = [];
	resetScanStores();
	cleanupOrchestration.pendingCleanup = null;
});

afterEach(() => {
	vi.useRealTimers();
});

describe('the selection bar', () => {
	it('says how many items and how much is selected, of everything found', async () => {
		render(CleanupView, viewProps());

		await fireEvent.click(screen.getByRole('checkbox', { name: /thumbnails/ }));
		await fireEvent.click(screen.getByRole('checkbox', { name: /pkg\.deb/ }));

		const bar = screen.getByRole('region', { name: 'Selection' });
		// 1 MB + 4 MB of the 10 MB in the cache report plus the 5 MB the dev report found.
		expect(bar).toHaveTextContent('2 items selected');
		expect(bar).toHaveTextContent('5.0 MB');
		expect(bar).toHaveTextContent('of 15 MB');
	});

	it('marks a selected row, and "Clear selection" empties every group', async () => {
		render(CleanupView, viewProps());

		await fireEvent.click(screen.getByRole('checkbox', { name: /thumbnails/ }));
		expect(screen.getByRole('checkbox', { name: /thumbnails/ }).closest('li')).toHaveClass('selected');

		await fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
		expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument();
		expect(screen.getByRole('checkbox', { name: /thumbnails/ })).not.toBeChecked();
	});

	it('keeps a selection made on one sub-tab while another is shown, and previews both', async () => {
		const props = viewProps();
		const view = render(CleanupView, props);

		await fireEvent.click(screen.getByRole('checkbox', { name: /pkg\.deb/ }));
		await fireEvent.click(screen.getByRole('checkbox', { name: /old\.txt/ }));
		await view.rerender({ ...props, section: 'dev' });
		await fireEvent.click(screen.getByRole('checkbox', { name: /node_modules/ }));

		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent('3 items selected');
		await fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));

		// Handed over per category; the order they run in is the orchestrator's to decide.
		expect(props.onRequestDelete).toHaveBeenCalledTimes(1);
		const groups = props.onRequestDelete.mock.calls[0][0] as CleanupGroup[];
		expect(groups.map((group) => [group.category, group.items.map((it) => it.name)])).toEqual([
			['trash', ['old.txt']],
			['apt_archives', ['pkg.deb']],
			['dev_cache', ['node_modules']]
		]);
	});
});

describe('the order deletes run in', () => {
	it('puts the categories that ask for a password last, and drops empty groups', () => {
		const groups: CleanupGroup[] = [
			{ category: 'apt_archives', items: [item('pkg.deb', 1)] },
			{ category: 'cache', items: [item('a', 1)] },
			{ category: 'trash', items: [] },
			{ category: 'large_files', items: [largeFile('movie.mkv', 1)] }
		];

		expect(deleteOrder(groups).map((group) => group.category)).toEqual(['cache', 'large_files', 'apt_archives']);
		expect(needsAuthentication('apt_archives')).toBe(true);
		expect(needsAuthentication('dnf_cache')).toBe(true);
		expect(needsAuthentication('trash')).toBe(false);
	});

	it('stages the preview in that order', () => {
		cleanupOrchestration.requestCleanupDelete([
			{ category: 'apt_archives', items: [item('pkg.deb', 1)] },
			{ category: 'trash', items: [item('old.txt', 1)] }
		]);

		expect(cleanupOrchestration.pendingCleanup?.map((group) => group.category)).toEqual(['trash', 'apt_archives']);
	});

	it('stages nothing for an empty selection', () => {
		cleanupOrchestration.requestCleanupDelete([{ category: 'trash', items: [] }]);

		expect(cleanupOrchestration.pendingCleanup).toBeNull();
	});
});

describe('one preview for the whole selection', () => {
	const groups: CleanupGroup[] = [
		{ category: 'cache', items: [item('thumbnails', 1 * MB)] },
		{ category: 'leftover_app_data', items: [leftover('discord', 2 * MB)] },
		{ category: 'apt_archives', items: [item('pkg.deb', 4 * MB)] }
	];

	it('lists every item under its own category, with each subtotal and the total', () => {
		render(CleanupConfirmDialog, { groups, onCancel: vi.fn(), onConfirm: vi.fn() });

		expect(screen.getByRole('heading', { name: 'Delete 3 items, 7.0 MB?' })).toBeInTheDocument();
		const sections = screen.getAllByRole('region');
		expect(sections.map((section) => section.getAttribute('aria-label'))).toEqual([
			'Application cache',
			'Leftover app data',
			'Downloaded package files (apt)'
		]);
		expect(within(sections[2]).getByText('pkg.deb')).toBeInTheDocument();
		expect(within(sections[2]).getByText('4.0 MB', { selector: 'h3 .dialog-figure' })).toBeInTheDocument();
	});

	it('says, before the user commits, which part asks to authenticate and that it runs last', () => {
		render(CleanupConfirmDialog, { groups, onCancel: vi.fn(), onConfirm: vi.fn() });

		expect(
			screen.getByText(/You'll be asked to authenticate for downloaded package files \(apt\): .* deleted last/)
		).toBeInTheDocument();
	});

	it('keeps each group’s own consequence under that group', () => {
		render(CleanupConfirmDialog, { groups, onCancel: vi.fn(), onConfirm: vi.fn() });

		const leftovers = screen.getByRole('region', { name: 'Leftover app data' });
		expect(within(leftovers).getByText(/reinstalling the app will not bring this back/)).toBeInTheDocument();
		expect(within(screen.getByRole('region', { name: 'Application cache' })).queryByText(/reinstalling/)).toBeNull();
	});

	it('asks for the hold when anything irreversible is in it, a plain Delete otherwise', () => {
		const first = render(CleanupConfirmDialog, { groups, onCancel: vi.fn(), onConfirm: vi.fn() });
		expect(screen.getByRole('button', { name: /Hold to delete/ })).toBeInTheDocument();
		first.unmount();

		render(CleanupConfirmDialog, { groups: [groups[0], groups[2]], onCancel: vi.fn(), onConfirm: vi.fn() });
		expect(screen.queryByRole('button', { name: /Hold to delete/ })).toBeNull();
		expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
	});
});

describe('confirming: one request per category, failures kept apart', () => {
	it('runs the password categories last and clears only what the backend confirmed', async () => {
		const order: string[] = [];
		invoke.mockImplementation((command: string, args?: { category: string }) => {
			if (command === 'delete_cleanup_items') {
				order.push(args!.category);
				if (args!.category === 'apt_archives') return Promise.reject('authentication dismissed');
				return Promise.resolve(`Deleted from ${args!.category}`);
			}
			if (command === 'scan_cleanup') return Promise.resolve(REPORT);
			return Promise.resolve(null);
		});
		const { component } = render(CleanupView, viewProps());
		await fireEvent.click(screen.getByRole('checkbox', { name: /pkg\.deb/ }));
		await fireEvent.click(screen.getByRole('checkbox', { name: /old\.txt/ }));

		cleanupOrchestration.requestCleanupDelete([
			{ category: 'apt_archives', items: [REPORT.apt_archives[0]] },
			{ category: 'trash', items: [REPORT.trash[0]] }
		]);
		await cleanupOrchestration.confirmCleanupDelete(undefined, (category) =>
			flushSync(() => (component as unknown as { clearSelection: (c: string) => void }).clearSelection(category))
		);

		expect(order).toEqual(['trash', 'apt_archives']);
		// Trash was deleted, so it left the selection; apt was refused, so it is still selected.
		expect(screen.getByRole('checkbox', { name: /old\.txt/ })).not.toBeChecked();
		expect(screen.getByRole('checkbox', { name: /pkg\.deb/ })).toBeChecked();
		// Each outcome said on its own, the failure naming its category.
		expect(toasts.toasts.map((toast) => [toast.type, toast.message])).toEqual([
			['success', 'Deleted from trash'],
			['error', 'Could not delete from Downloaded package files (apt): authentication dismissed']
		]);
		// One re-scan of the one report the confirmed delete touched.
		expect(invoke.mock.calls.filter(([command]) => command === 'scan_cleanup')).toHaveLength(1);
	});
});

describe('the header', () => {
	function answer(overrides: Record<string, (args?: unknown) => Promise<unknown>> = {}) {
		invoke.mockImplementation((command: string, args?: unknown) => {
			if (overrides[command]) return overrides[command](args);
			if (command === 'load_preferences')
				return Promise.resolve({
					refresh_seconds: 0,
					sort_column: 'memory',
					sort_descending: true,
					show_system: false,
					system_overrides: {},
					onboarding_completed: true,
					ui_scale: 1.0,
					vitals_poll_ms: 5000,
					big_files_min_size_bytes: 100 * MB
				});
			if (command === 'scan_cleanup') return Promise.resolve(REPORT);
			if (command === 'scan_dev_caches') return Promise.resolve({ rust: [], node: [devItem('node_modules', 5 * MB)], python: [] });
			if (command === 'scan_leftover_app_data') return Promise.resolve({ snap: [leftover('discord', 2 * MB)], flatpak: [] });
			if (command === 'scan_large_files') return Promise.resolve([largeFile('movie.mkv', 2 * GB)]);
			return Promise.resolve(null);
		});
	}

	async function openCleanerTab(name: string) {
		vi.useFakeTimers();
		const view = render(App);
		await vi.advanceTimersByTimeAsync(0);
		const rail = screen.getByRole('navigation', { name: 'Sections' });
		await fireEvent.click(within(rail).getByRole('button', { name: 'Cleaner' }));
		await fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }));
		await vi.advanceTimersByTimeAsync(0);
		return view;
	}

	const calls = (command: string) => invoke.mock.calls.filter(([c]) => c === command);
	const line = () => document.querySelector('.page-header .subtitle')?.textContent ?? '';

	it('System & Trash: its line, its refresh, and "Select all safe" that only selects', async () => {
		answer();
		await openCleanerTab('System & Trash');

		expect(line()).toMatch(/can be freed: .* cache, .* trash and .* package files/);
		const before = calls('scan_cleanup').length;
		await fireEvent.click(screen.getByRole('button', { name: 'Refresh Cleaner' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(calls('scan_cleanup').length).toBe(before + 1);

		await fireEvent.click(screen.getByRole('button', { name: 'Select all safe' }));
		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent('4 items selected');
		// Selected, not deleted, and no preview opened on its own.
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(calls('delete_cleanup_items')).toHaveLength(0);

		await fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));
		expect(screen.getByRole('dialog')).toBeInTheDocument();
		expect(screen.getByText(/You'll be asked to authenticate for downloaded package files \(apt\)/)).toBeInTheDocument();
	});

	it('Developer environments and Leftovers: each refreshes its own scan', async () => {
		answer();
		await openCleanerTab('Dev Environments');
		expect(line()).toMatch(/in \d+ build folders?/);
		const dev = calls('scan_dev_caches').length;
		await fireEvent.click(screen.getByRole('button', { name: 'Refresh Cleaner' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(calls('scan_dev_caches').length).toBe(dev + 1);

		await fireEvent.click(screen.getByRole('tab', { name: /^Leftovers/ }));
		await vi.advanceTimersByTimeAsync(0);
		expect(line()).toMatch(/left behind by \d+ uninstalled apps?/);
		const leftovers = calls('scan_leftover_app_data').length;
		await fireEvent.click(screen.getByRole('button', { name: 'Refresh Cleaner' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(calls('scan_leftover_app_data').length).toBe(leftovers + 1);
	});

	it('Large Files: a new threshold is saved and re-read at once', async () => {
		answer();
		await openCleanerTab('Large Files');
		expect(line()).toMatch(/file.* over 100 MB/);
		expect(calls('scan_large_files').at(-1)?.[1]).toEqual({ minSizeBytes: 100 * MB });

		await fireEvent.click(screen.getByRole('combobox', { name: 'Minimum file size' }));
		await fireEvent.click(screen.getByRole('option', { name: '1 GB' }));
		await vi.advanceTimersByTimeAsync(0);

		expect(calls('scan_large_files').at(-1)?.[1]).toEqual({ minSizeBytes: 1 * GB });
		expect(calls('save_preferences').at(-1)?.[1]).toMatchObject({
			preferences: expect.objectContaining({ big_files_min_size_bytes: 1 * GB })
		});
	});

	it('a failed first scan is the page, with "Try again"', async () => {
		answer({ scan_cleanup: () => Promise.reject('permission denied') });
		await openCleanerTab('System & Trash');

		expect(screen.getByText('The scan failed')).toBeInTheDocument();
		expect(screen.getByText('permission denied')).toBeInTheDocument();
		expect(screen.queryByText(/Nothing to clean/)).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
	});
});

describe('the line under the title', () => {
	it('are blank before a scan, never a zero', () => {
		expect(cacheLineFor(null)).toBeNull();
		expect(devLineFor(null)).toBeNull();
		expect(leftoversLineFor(null)).toBeNull();
		expect(largeFilesLineFor(null, 100 * MB)).toBeNull();
	});

	it('split System & Trash into what it is made of, leaving out what measured nothing', () => {
		expect(cacheLineFor(REPORT)).toBe('10 MB can be freed: 4.0 MB cache, 2.0 MB trash and 4.0 MB package files.');
		expect(cacheLineFor({ ...REPORT, apt_archives: [] })).toBe('6.0 MB can be freed: 4.0 MB cache and 2.0 MB trash.');
		// A split of one part would only say the same figure twice.
		expect(cacheLineFor({ ...REPORT, apt_archives: [], trash: [] })).toBe('4.0 MB can be freed.');
	});

	it('say a finished scan that found nothing as a fact, not as a zero', () => {
		expect(cacheLineFor({ ...REPORT, cache: [], trash: [], apt_archives: [] })).toBe('Nothing to free here.');
		expect(largeFilesLineFor([], 1 * GB)).toBe('No files over 1.0 GB.');
	});

	it('say the Large Files threshold they were found at', () => {
		expect(largeFilesLineFor([largeFile('movie.mkv', 2 * GB)], 1 * GB)).toBe('2.0 GB in 1 file over 1.0 GB.');
	});
});
