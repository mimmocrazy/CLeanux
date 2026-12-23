/**
 * Phase 25C — `formatRelativeAge`, the first real UI consumer of `modified_unix` anywhere in
 * this codebase. Uses a fixed `nowEpochSeconds` throughout so nothing here depends on the clock
 * the suite happens to run at.
 */
import { describe, expect, it } from 'vitest';
import { formatRelativeAge } from '../../src/lib/format';

const DAY = 86_400;
const NOW = 1_700_000_000; // an arbitrary, fixed "now"

describe('formatRelativeAge', () => {
	it('reads "today" for anything modified within the last day', () => {
		expect(formatRelativeAge(NOW, NOW)).toBe('today');
		expect(formatRelativeAge(NOW - DAY / 2, NOW)).toBe('today');
	});

	it('reads "yesterday" for exactly one day ago', () => {
		expect(formatRelativeAge(NOW - DAY, NOW)).toBe('yesterday');
	});

	it('counts days up to a month', () => {
		expect(formatRelativeAge(NOW - 3 * DAY, NOW)).toBe('3 days ago');
		expect(formatRelativeAge(NOW - 29 * DAY, NOW)).toBe('29 days ago');
	});

	it('switches to months, singular and plural', () => {
		expect(formatRelativeAge(NOW - 30 * DAY, NOW)).toBe('1 month ago');
		expect(formatRelativeAge(NOW - 90 * DAY, NOW)).toBe('3 months ago');
	});

	it('switches to years, singular and plural', () => {
		expect(formatRelativeAge(NOW - 365 * DAY, NOW)).toBe('1 year ago');
		expect(formatRelativeAge(NOW - 800 * DAY, NOW)).toBe('2 years ago');
	});

	it('never hides a file behind a filter — this is informational only', () => {
		// There is no "too old" or "too new" branch to test: every value renders to a string,
		// none of them a rejection. This test exists so a future filter-shaped edit gets caught.
		expect(formatRelativeAge(NOW - 10 * 365 * DAY, NOW)).toBe('10 years ago');
	});

	it('states plainly when the platform reported no modification time, rather than guessing', () => {
		expect(formatRelativeAge(null, NOW)).toBe('modification time unknown');
		expect(formatRelativeAge(undefined, NOW)).toBe('modification time unknown');
	});

	it('refuses to invent an age from a non-finite value', () => {
		expect(formatRelativeAge(Number.NaN, NOW)).toBe('modification time unknown');
	});

	it('treats a future timestamp as "today" rather than a negative age', () => {
		expect(formatRelativeAge(NOW + DAY, NOW)).toBe('today');
	});
});
