/**
 * Phase 33's `installedAppsScan` store — coverage for the one line in `resetScanStores()`
 * that is easy to forget when a new store is added (the plan's own explicit warning: "the
 * existing array is the checklist"). Everything else about `ScanStore`/`ensureScanned` is
 * already covered by the pre-existing scans this store copies the shape of; this file only
 * has to prove the new one was actually wired in, not re-test the generic machinery.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { ensureScanned, installedAppsScan, resetScanStores } = await import(
	'../../src/lib/stores/scans.svelte'
);

describe('installedAppsScan', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	it('starts empty, with no scan run yet', () => {
		expect(installedAppsScan.result).toBeNull();
		expect(installedAppsScan.pending).toBe(false);
		expect(installedAppsScan.error).toBeNull();
	});

	it('is cleared by resetScanStores after holding a result', async () => {
		invoke.mockResolvedValue([{ id: 'apt:x', name: 'X' }]);

		await ensureScanned(installedAppsScan, 'scan_installed_apps');
		expect(installedAppsScan.result).not.toBeNull();

		resetScanStores();

		expect(installedAppsScan.result).toBeNull();
		expect(installedAppsScan.pending).toBe(false);
		expect(installedAppsScan.error).toBeNull();
	});

	it('shares one in-flight scan_installed_apps call across concurrent callers', async () => {
		let resolve!: (value: unknown[]) => void;
		invoke.mockImplementation(
			() =>
				new Promise((res) => {
					resolve = res;
				})
		);

		const first = ensureScanned(installedAppsScan, 'scan_installed_apps');
		const second = ensureScanned(installedAppsScan, 'scan_installed_apps');

		resolve([]);
		await Promise.all([first, second]);

		expect(invoke).toHaveBeenCalledTimes(1);
	});

	it('records a failure on the store instead of throwing back to the caller', async () => {
		invoke.mockRejectedValue('dpkg is locked');

		await expect(ensureScanned(installedAppsScan, 'scan_installed_apps')).resolves.toBeNull();

		expect(installedAppsScan.error).toBe('dpkg is locked');
		expect(installedAppsScan.result).toBeNull();
	});
});
