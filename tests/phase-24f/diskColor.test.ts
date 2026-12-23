/**
 * Phase 24F — Disk Usage's own two-stop ramp.
 *
 * `diskColor()` is `loadColor()`'s counterpart for `FilesystemBars` and `DiskTree` only: below
 * the shared 85% alarm boundary it blends between `--metric-disk-ramp-start` and `-end` rather
 * than stepping through the idle/moderate/high tiers, and at/above that boundary it still
 * resolves to `--load-critical` — the one point where it agrees with `loadColor()` exactly.
 */
import { describe, expect, it } from 'vitest';
import { diskColor } from '../../src/lib/diskColor';

describe('diskColor', () => {
	it('treats a missing reading as no colour at all, the faint fallback', () => {
		expect(diskColor(null)).toBe('var(--color-ink-faint)');
		expect(diskColor(undefined)).toBe('var(--color-ink-faint)');
		expect(diskColor(NaN)).toBe('var(--color-ink-faint)');
	});

	it('sits at the ramp start at 0%', () => {
		expect(diskColor(0)).toBe(
			'color-mix(in srgb, var(--metric-disk-ramp-end) 0%, var(--metric-disk-ramp-start))'
		);
	});

	it('blends toward the ramp end as the reading grows', () => {
		expect(diskColor(42)).toBe(
			'color-mix(in srgb, var(--metric-disk-ramp-end) 50%, var(--metric-disk-ramp-start))'
		);
	});

	it('reaches the ramp end at the highest reading before the alarm boundary', () => {
		expect(diskColor(84)).toBe(
			'color-mix(in srgb, var(--metric-disk-ramp-end) 100%, var(--metric-disk-ramp-start))'
		);
	});

	it('turns critical at 85 and stays critical through 100, same boundary as loadTier()', () => {
		expect(diskColor(85)).toBe('var(--load-critical)');
		expect(diskColor(100)).toBe('var(--load-critical)');
	});

	it('clamps out-of-range readings rather than erroring', () => {
		expect(diskColor(-5)).toBe(
			'color-mix(in srgb, var(--metric-disk-ramp-end) 0%, var(--metric-disk-ramp-start))'
		);
		expect(diskColor(150)).toBe('var(--load-critical)');
	});
});
