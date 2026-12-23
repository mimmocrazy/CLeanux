/**
 * Phase 61B — the header's figures: the line under the Applications title and the sub-tab counts.
 *
 * Nothing is invented: no reading, no figure. A tab count of zero is blank (it would read as a
 * to-do), while the line states what a reading it has says, zeros included. Phase 64 replaced the
 * strip of labelled figures with one sentence; the rules are the same.
 */
import { describe, expect, it } from 'vitest';

import {
	applicationsTabCounts,
	cleanerTabCounts,
	runningLineFor,
	updatesTabCounts,
	withCounts
} from '../../src/lib/headerFigures';
import type { CleanupReport, ProcessListing, UpdateReport } from '../../src/lib/types';

const listing = (groups: { processes: number; kb: number; key?: string; system?: boolean }[]) =>
	({
		groups: groups.map(({ processes, kb, key = 'app', system = false }) => ({
			key,
			is_system: system,
			processes: Array.from({ length: processes }, () => ({})),
			memory_kilobytes: kb
		}))
	}) as unknown as ProcessListing;

const updates = (apt: number, snaps = 0, flatpaks = 0) =>
	({
		apt: Array.from({ length: apt }, () => ({})),
		snaps: Array.from({ length: snaps }, () => ({})),
		flatpaks: Array.from({ length: flatpaks }, () => ({}))
	}) as unknown as UpdateReport;

describe('runningLineFor', () => {
	it('says nothing before the first reading', () => {
		expect(runningLineFor(null)).toBeNull();
	});

	it('states the apps open, and every process behind them, the system\'s included', () => {
		const reading = listing([
			{ processes: 3, kb: 1, key: 'firefox' },
			{ processes: 1, kb: 1, key: 'files' },
			{ processes: 4, kb: 1, key: 'systemd', system: true }
		]);
		expect(runningLineFor(reading)).toBe('2 apps open, 8 processes in all.');
	});

	it('follows the user\'s own correction of what counts as an app', () => {
		const reading = listing([
			{ processes: 1, kb: 1, key: 'firefox' },
			{ processes: 1, kb: 1, key: 'daemon', system: true }
		]);
		expect(runningLineFor(reading, { daemon: false })).toBe('2 apps open, 2 processes in all.');
		expect(runningLineFor(reading, { firefox: true })).toBe('0 apps open, 2 processes in all.');
	});

	it('says a single one in the singular', () => {
		expect(runningLineFor(listing([{ processes: 1, kb: 1 }]))).toBe('1 app open, 1 process in all.');
	});
});

describe('tab counts', () => {
	it('counts the running apps, and says so to a screen reader', () => {
		expect(applicationsTabCounts(listing([{ processes: 1, kb: 1 }]))).toEqual({
			live: { count: '1', countLabel: '1 app running' }
		});
		expect(applicationsTabCounts(null)).toEqual({});
		expect(applicationsTabCounts(listing([]))).toEqual({});
	});

	it('gives each manager its own pending count, and none at zero or before a scan', () => {
		expect(updatesTabCounts(updates(3, 2, 0))).toEqual({
			apt: { count: '3', countLabel: '3 updates' },
			snap: { count: '2', countLabel: '2 updates' }
		});
		expect(updatesTabCounts(null)).toEqual({});
	});

	it('puts what System & Trash can free on its tab', () => {
		const report = { cache: [{ size_bytes: 3 * 1024 ** 3 }], trash: [], apt_archives: [] } as unknown as CleanupReport;

		expect(cleanerTabCounts(report)).toEqual({ cache: { count: '3.0 GB', countLabel: '3.0 GB can be freed' } });
		expect(cleanerTabCounts(null)).toEqual({});
	});

	it('lays counts over a tab list without touching the tabs that have none', () => {
		const tabs = [
			{ id: 'apt', label: 'Apt' },
			{ id: 'snap', label: 'Snap' }
		];

		expect(withCounts(tabs, { apt: { count: '3', countLabel: '3 updates' } })).toEqual([
			{ id: 'apt', label: 'Apt', count: '3', countLabel: '3 updates' },
			{ id: 'snap', label: 'Snap' }
		]);
	});
});
