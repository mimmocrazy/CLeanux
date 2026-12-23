/**
 * Phase 43 — `cleanupOrchestration.svelte.ts` in isolation.
 *
 * `CleanupOrchestration` is Phase 43's extraction of `App.svelte`'s four cleanup scans plus
 * both preview/confirm/delete flows (cleanup categories and dpkg residual configs) into their
 * own class. The scan results themselves still live in the shared `ScanStore` singletons from
 * `scans.svelte.ts`, so this file also uses `resetScanStores()` in `beforeEach` — the same
 * convention `tests/phase-33/scans-store.test.ts` established — since those stores, and this
 * controller's own `pendingCleanup`/`residualPackages`/`pendingPurge` fields, are module-level
 * singletons that would otherwise leak state between tests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	cleanupScan,
	devCacheScan,
	largeFilesScan,
	leftoversScan,
	resetScanStores
} from '../../src/lib/stores/scans.svelte';
import type {
	CleanupItem,
	DevCacheItem,
	LargeFileItem,
	LeftoverItem,
	ResidualPackage
} from '../../src/lib/types';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { cleanupOrchestration } = await import('../../src/lib/stores/cleanupOrchestration.svelte');
const { toasts } = await import('../../src/lib/toasts.svelte');

function cleanupItem(path: string): CleanupItem {
	return { name: path, path, size_bytes: 1000, original_path: null, deleted_at: null };
}

function devCacheItem(path: string): DevCacheItem {
	return { ecosystem: 'node', scope: 'project', name: path, path, size_bytes: 2000, modified_unix: null };
}

function leftoverItem(path: string): LeftoverItem {
	return { source: 'snap', name: path, path, size_bytes: 3000, modified_unix: null };
}

function largeFileItem(path: string): LargeFileItem {
	return { folder: 'download', name: path, path, size_bytes: 4000, modified_unix: null };
}

function residualPackage(selector: string): ResidualPackage {
	return {
		name: selector,
		architecture: 'amd64',
		selector,
		version: '1.0',
		summary: 'test package',
		conffiles: [],
		info_files: [],
		bytes_on_disk: 0
	};
}

beforeEach(() => {
	invoke.mockReset();
	toasts.toasts = [];
	resetScanStores();
	cleanupOrchestration.pendingCleanup = null;
	cleanupOrchestration.residualPackages = null;
	cleanupOrchestration.residualError = null;
	cleanupOrchestration.residualUpdatedAt = null;
	cleanupOrchestration.dpkgLoading = false;
	cleanupOrchestration.pendingPurge = null;
});

afterEach(() => {
	vi.useRealTimers();
});

describe('cleanupOrchestration (Phase 43): scanCleanup()', () => {
	it('populates the shared cleanupScan store, toggling cleanupLoading around the call', async () => {
		const report = { cache: [cleanupItem('/tmp/a')], trash: [], apt_archives: [] };
		invoke.mockResolvedValue(report);

		const promise = cleanupOrchestration.scanCleanup();
		expect(cleanupOrchestration.cleanupLoading).toBe(true);
		await promise;

		expect(cleanupOrchestration.cleanupLoading).toBe(false);
		expect(cleanupOrchestration.cleanupReport).toEqual(report);
		expect(cleanupScan.result).toEqual(report);
	});

	it('a failed first scan becomes the page error (no toast) and clears loading', async () => {
		invoke.mockRejectedValue('permission denied');

		await cleanupOrchestration.scanCleanup();

		expect(cleanupOrchestration.cleanupLoading).toBe(false);
		expect(cleanupOrchestration.cleanupError).toBe('permission denied');
		expect(toasts.toasts).toHaveLength(0);
	});

	it('a failed re-scan keeps the earlier result on screen and reports a toast', async () => {
		const report = { cache: [cleanupItem('/tmp/a')], trash: [], apt_archives: [] };
		// Each scan is followed by a reading of the free space.
		invoke.mockResolvedValueOnce(report).mockResolvedValueOnce([]).mockRejectedValueOnce('permission denied');

		await cleanupOrchestration.scanCleanup();
		await cleanupOrchestration.scanCleanup();

		expect(cleanupOrchestration.cleanupReport).toEqual(report);
		expect(cleanupOrchestration.cleanupError).toBeNull();
		expect(toasts.toasts.some((t) => t.type === 'error')).toBe(true);
	});
});

describe('cleanupOrchestration (Phase 43): the other three scans', () => {
	it('scanDevCaches populates the shared devCacheScan store', async () => {
		const report = { rust: [], node: [devCacheItem('~/proj/node_modules')], python: [] };
		invoke.mockResolvedValue(report);

		await cleanupOrchestration.scanDevCaches();

		expect(cleanupOrchestration.devCacheReport).toEqual(report);
		expect(devCacheScan.result).toEqual(report);
	});

	it('scanLeftovers populates the shared leftoversScan store', async () => {
		const report = { snap: [leftoverItem('~/snap/old-app')], flatpak: [] };
		invoke.mockResolvedValue(report);

		await cleanupOrchestration.scanLeftovers();

		expect(cleanupOrchestration.leftoversReport).toEqual(report);
		expect(leftoversScan.result).toEqual(report);
	});

	it('scanLargeFiles forwards minSizeBytes and populates the shared largeFilesScan store', async () => {
		const list = [largeFileItem('~/Downloads/movie.mkv')];
		invoke.mockResolvedValue(list);

		await cleanupOrchestration.scanLargeFiles(50 * 1024 * 1024);

		expect(invoke).toHaveBeenCalledWith('scan_large_files', { minSizeBytes: 50 * 1024 * 1024 });
		expect(cleanupOrchestration.largeFilesReport).toEqual(list);
		expect(largeFilesScan.result).toEqual(list);
	});
});

describe('cleanupOrchestration (Phase 43): requestCleanupDelete() / cancelCleanupDelete()', () => {
	it('stages a category and its items; cancelling drops the staged selection', () => {
		const items = [cleanupItem('/tmp/a')];

		cleanupOrchestration.requestCleanupDelete([{ category: 'trash', items }]);
		expect(cleanupOrchestration.pendingCleanup).toEqual([{ category: 'trash', items }]);

		cleanupOrchestration.cancelCleanupDelete();
		expect(cleanupOrchestration.pendingCleanup).toBeNull();
	});
});

describe('cleanupOrchestration (Phase 43): confirmCleanupDelete()', () => {
	it('does nothing when nothing is pending', async () => {
		await cleanupOrchestration.confirmCleanupDelete();

		expect(invoke).not.toHaveBeenCalled();
	});

	it('deletes the staged items, reports success, runs the callback, then re-scans (trash → scanCleanup)', async () => {
		cleanupOrchestration.requestCleanupDelete([
			{ category: 'trash', items: [cleanupItem('/home/user/.local/share/Trash/foo')] }
		]);
		invoke.mockImplementation((command: string) => {
			if (command === 'delete_cleanup_items') return Promise.resolve('Deleted 1 item');
			if (command === 'scan_cleanup') {
				return Promise.resolve({ cache: [], trash: [], apt_archives: [] });
			}
			return Promise.resolve(null);
		});
		const onDeleted = vi.fn();

		await cleanupOrchestration.confirmCleanupDelete(undefined, onDeleted);

		expect(invoke).toHaveBeenCalledWith('delete_cleanup_items', {
			category: 'trash',
			paths: ['/home/user/.local/share/Trash/foo']
		});
		expect(cleanupOrchestration.pendingCleanup).toBeNull();
		expect(onDeleted).toHaveBeenCalledTimes(1);
		expect(onDeleted).toHaveBeenCalledWith('trash');
		expect(toasts.toasts.some((t) => t.type === 'success')).toBe(true);
		expect(invoke).toHaveBeenCalledWith('scan_cleanup');
	});

	it('re-scans through scanDevCaches for the dev_cache category', async () => {
		cleanupOrchestration.requestCleanupDelete([{ category: 'dev_cache', items: [devCacheItem('~/proj/node_modules')] }]);
		invoke.mockImplementation((command: string) => {
			if (command === 'delete_cleanup_items') return Promise.resolve('Deleted 1 item');
			if (command === 'scan_dev_caches') return Promise.resolve({ rust: [], node: [], python: [] });
			return Promise.resolve(null);
		});

		await cleanupOrchestration.confirmCleanupDelete();

		expect(invoke).toHaveBeenCalledWith('scan_dev_caches');
	});

	it('re-scans through scanLeftovers for the leftover_app_data category', async () => {
		cleanupOrchestration.requestCleanupDelete([
			{ category: 'leftover_app_data', items: [leftoverItem('~/snap/old-app')] }
		]);
		invoke.mockImplementation((command: string) => {
			if (command === 'delete_cleanup_items') return Promise.resolve('Deleted 1 item');
			if (command === 'scan_leftover_app_data') return Promise.resolve({ snap: [], flatpak: [] });
			return Promise.resolve(null);
		});

		await cleanupOrchestration.confirmCleanupDelete();

		expect(invoke).toHaveBeenCalledWith('scan_leftover_app_data');
	});

	it('re-scans through scanLargeFiles, forwarding largeFilesMinSizeBytes, for the large_files category', async () => {
		cleanupOrchestration.requestCleanupDelete([
			{ category: 'large_files', items: [largeFileItem('~/Downloads/movie.mkv')] }
		]);
		invoke.mockImplementation((command: string) => {
			if (command === 'delete_cleanup_items') return Promise.resolve('Deleted 1 item');
			if (command === 'scan_large_files') return Promise.resolve([]);
			return Promise.resolve(null);
		});

		await cleanupOrchestration.confirmCleanupDelete(100 * 1024 * 1024);

		expect(invoke).toHaveBeenCalledWith('scan_large_files', { minSizeBytes: 100 * 1024 * 1024 });
	});

	it('a failed delete reports an error toast, clears the pending selection, and does not re-scan', async () => {
		cleanupOrchestration.requestCleanupDelete([{ category: 'trash', items: [cleanupItem('/tmp/a')] }]);
		invoke.mockImplementation((command: string) => {
			if (command === 'delete_cleanup_items') return Promise.reject('not permitted');
			return Promise.resolve(null);
		});

		await cleanupOrchestration.confirmCleanupDelete();

		expect(cleanupOrchestration.pendingCleanup).toBeNull();
		expect(toasts.toasts.some((t) => t.type === 'error')).toBe(true);
		expect(invoke).not.toHaveBeenCalledWith('scan_cleanup');
	});
});

describe('cleanupOrchestration (Phase 43): dpkg residual configs', () => {
	it('scanResidualConfigs populates residualPackages, toggling dpkgLoading', async () => {
		const packages = [residualPackage('foo:amd64')];
		invoke.mockResolvedValue(packages);

		const promise = cleanupOrchestration.scanResidualConfigs();
		expect(cleanupOrchestration.dpkgLoading).toBe(true);
		await promise;

		expect(cleanupOrchestration.dpkgLoading).toBe(false);
		expect(cleanupOrchestration.residualPackages).toEqual(packages);
	});

	it('a failed first scan becomes the page error, not a toast, and clears dpkgLoading', async () => {
		// Phase 61C: with nothing listed yet the failure is what the Configs page shows, with
		// "Try again"; a toast would vanish and leave an empty list that reads as "nothing".
		invoke.mockRejectedValue('dpkg unreadable');

		await cleanupOrchestration.scanResidualConfigs();

		expect(cleanupOrchestration.dpkgLoading).toBe(false);
		expect(cleanupOrchestration.residualError).toBe('dpkg unreadable');
		expect(toasts.toasts.some((t) => t.type === 'error')).toBe(false);
	});

	it('a failed re-scan over an existing list keeps the list and reports an error toast', async () => {
		cleanupOrchestration.residualPackages = [residualPackage('foo:amd64')];
		invoke.mockRejectedValue('dpkg unreadable');

		await cleanupOrchestration.scanResidualConfigs();

		expect(cleanupOrchestration.dpkgLoading).toBe(false);
		expect(cleanupOrchestration.residualPackages).toHaveLength(1);
		expect(toasts.toasts.some((t) => t.type === 'error')).toBe(true);
	});

	it('a successful scan clears an earlier error and stamps when it ran', async () => {
		cleanupOrchestration.residualError = 'dpkg unreadable';
		invoke.mockResolvedValue([]);

		await cleanupOrchestration.scanResidualConfigs();

		expect(cleanupOrchestration.residualError).toBeNull();
		expect(cleanupOrchestration.residualUpdatedAt).toBeInstanceOf(Date);
	});

	it('requestPurge stages packages; cancelPurge drops them', () => {
		const packages = [residualPackage('foo:amd64')];

		cleanupOrchestration.requestPurge(packages);
		expect(cleanupOrchestration.pendingPurge).toEqual(packages);

		cleanupOrchestration.cancelPurge();
		expect(cleanupOrchestration.pendingPurge).toBeNull();
	});

	describe('confirmPurge()', () => {
		it('does nothing when nothing is pending', async () => {
			await cleanupOrchestration.confirmPurge();

			expect(invoke).not.toHaveBeenCalled();
		});

		it('purges the staged packages, reports success, runs the callback, then re-scans', async () => {
			cleanupOrchestration.requestPurge([
				residualPackage('foo:amd64'),
				residualPackage('bar:amd64')
			]);
			invoke.mockImplementation((command: string) => {
				if (command === 'purge_residual_configs') return Promise.resolve('Purged 2 packages');
				if (command === 'scan_residual_configs') return Promise.resolve([]);
				return Promise.resolve(null);
			});
			const onPurged = vi.fn();

			await cleanupOrchestration.confirmPurge(onPurged);

			expect(invoke).toHaveBeenCalledWith('purge_residual_configs', {
				selectors: ['foo:amd64', 'bar:amd64']
			});
			expect(cleanupOrchestration.pendingPurge).toBeNull();
			expect(onPurged).toHaveBeenCalledTimes(1);
			expect(toasts.toasts.some((t) => t.type === 'success')).toBe(true);
			expect(invoke).toHaveBeenCalledWith('scan_residual_configs');
		});

		it('a failed purge reports an error toast, clears the pending selection, and does not re-scan', async () => {
			cleanupOrchestration.requestPurge([residualPackage('foo:amd64')]);
			invoke.mockImplementation((command: string) => {
				if (command === 'purge_residual_configs') return Promise.reject('not permitted');
				return Promise.resolve(null);
			});

			await cleanupOrchestration.confirmPurge();

			expect(cleanupOrchestration.pendingPurge).toBeNull();
			expect(toasts.toasts.some((t) => t.type === 'error')).toBe(true);
			expect(invoke).not.toHaveBeenCalledWith('scan_residual_configs');
		});
	});
});
