/**
 * Phase 23B — the load ramp's boundaries.
 *
 * One function decides idle/moderate/high/critical for every component that colours a
 * percentage, so this file is where the four thresholds actually get pinned: 40, 70 and 85,
 * half-open upward so a reading of exactly 70 is "high", not "moderate".
 */
import { describe, expect, it } from 'vitest';
import { loadTier } from '../../src/lib/load';

describe('loadTier', () => {
	it('is idle below 40, and stays idle right up to the boundary', () => {
		expect(loadTier(0)).toBe('idle');
		expect(loadTier(39.9)).toBe('idle');
	});

	it('is moderate from 40 up to just under 70', () => {
		expect(loadTier(40)).toBe('moderate');
		expect(loadTier(69.9)).toBe('moderate');
	});

	it('is high from 70 up to just under 85', () => {
		expect(loadTier(70)).toBe('high');
		expect(loadTier(84.9)).toBe('high');
	});

	it('is critical from 85 upward, including 100', () => {
		expect(loadTier(85)).toBe('critical');
		expect(loadTier(100)).toBe('critical');
	});

	it('treats a missing reading as no tier at all, not as idle', () => {
		expect(loadTier(null)).toBeNull();
		expect(loadTier(undefined)).toBeNull();
		expect(loadTier(NaN)).toBeNull();
	});

	it('clamps out-of-range readings to the tier at that end, rather than erroring', () => {
		expect(loadTier(-5)).toBe('idle');
		expect(loadTier(150)).toBe('critical');
	});
});
