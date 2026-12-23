/**
 * Phase 54, fix 2 — `ScanStore`'s generation guard, tested in isolation from any component.
 *
 * Every manual "action -> re-scan" and "Refresh button" call site in the app funnels its write
 * through one of these shared stores. Rather than duplicating a race test at each of the ~8
 * call sites that now use it, this file proves the shared primitive itself: a superseded
 * token's `set()`/`clear()` is dropped, the current token's is applied, and omitting a token
 * always applies — the exact backward-compatibility `ensureScanned` and `PortsView`'s
 * `identify()`/`merge()` depend on, since neither of them was touched by this phase.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanupScan, resetScanStores } from '../../src/lib/stores/scans.svelte';

beforeEach(() => {
	resetScanStores();
});

describe('ScanStore generation guard', () => {
	it('applies a set() carrying the current token', () => {
		const token = cleanupScan.begin();
		cleanupScan.set({ items: [] } as never, token);
		expect(cleanupScan.result).toEqual({ items: [] });
	});

	it('drops a set() carrying a superseded token', () => {
		const stale = cleanupScan.begin();
		const current = cleanupScan.begin();
		cleanupScan.set({ items: ['fresh'] } as never, current);

		cleanupScan.set({ items: ['stale'] } as never, stale);

		expect(cleanupScan.result).toEqual({ items: ['fresh'] });
	});

	it('drops a clear() carrying a superseded token', () => {
		const stale = cleanupScan.begin();
		const current = cleanupScan.begin();
		cleanupScan.set({ items: ['fresh'] } as never, current);

		cleanupScan.clear(stale);

		expect(cleanupScan.result).toEqual({ items: ['fresh'] });
	});

	it('applies a clear() carrying the current token', () => {
		const token = cleanupScan.begin();
		cleanupScan.set({ items: ['fresh'] } as never, token);

		cleanupScan.clear(token);

		expect(cleanupScan.result).toBeNull();
	});

	it('always applies set()/clear() when no token is given, preserving unguarded callers', () => {
		cleanupScan.begin();
		cleanupScan.begin();

		cleanupScan.set({ items: ['unguarded'] } as never);
		expect(cleanupScan.result).toEqual({ items: ['unguarded'] });

		cleanupScan.clear();
		expect(cleanupScan.result).toBeNull();
	});

	it('current() reports whether a token is still the latest one issued', () => {
		const first = cleanupScan.begin();
		const second = cleanupScan.begin();

		expect(cleanupScan.current(first)).toBe(false);
		expect(cleanupScan.current(second)).toBe(true);
		expect(cleanupScan.current(undefined)).toBe(true);
	});
});
