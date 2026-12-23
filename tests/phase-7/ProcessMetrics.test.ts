/**
 * Phase 7 — the two measured columns in the Applications list.
 *
 * One distinction is worth more than everything else here: a blank cell means "the kernel
 * would not let this user look", and a zero means "measured, and idle". On a typical desktop
 * roughly three quarters of processes fall in the first case, so a renderer that folded them
 * into `0 B/s` would describe a busy machine as an idle one — with the confidence of a
 * number rather than the honesty of a dash.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import { formatFdCount, formatRate } from '../../src/lib/format';
import type { AppGroup, GroupedProcess, ProcessMetrics } from '../../src/lib/types';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const ProcessList = (await import('../../src/lib/ProcessList.svelte')).default;

function process(pid: number, label: string): GroupedProcess {
	return {
		pid,
		ppid: 1,
		label,
		uid: 1000,
		start_time: 4500,
		memory_kilobytes: 100_000,
		memory_exact: true,
		exe: '/usr/bin/python3',
		cpu_percent: 1,
		threads: 4,
	};
}

function group(key: string, processes: GroupedProcess[]): AppGroup {
	return {
		key,
		name: key,
		icon: null,
		icon_data_uri: null,
		origin: { kind: 'deb' },
		signal: 'exe_path',
		processes,
		memory_kilobytes: processes.length * 100_000,
		memory_exact: true,
		is_system: false,
		cpu_percent: 1,
		started_ticks: 4500,
		threads: processes.length * 4,
	};
}

const LISTING = {
	groups: [group('Editor', [process(2000, 'main'), process(2001, 'helper')])],
	current_uid: 1000,
	has_inexact_memory: false,
	has_cpu_baseline: true,
	boot_time_epoch: 1_700_000_000,
	ticks_per_second: 100,
	system: null,
};

function rate(read: number, write: number) {
	return {
		read_bytes_per_second: read,
		write_bytes_per_second: write,
		interval_seconds: 2,
	};
}

function show(metrics: ProcessMetrics | null) {
	return render(ProcessList, {
		props: {
			listing: LISTING,
			metrics,
			search: '',
			sortColumn: 'memory',
			sortDescending: true,
			showSystem: false,
			systemOverrides: {},
			onSort: () => {},
			onShowSystemChange: () => {},
			onToggleSystemOverride: () => {},
			onTerminate: () => {},
		},
	});
}

describe('formatRate', () => {
	it('renders a missing measurement as a dash and never as zero', () => {
		expect(formatRate(null)).toBe('—');
		expect(formatRate(undefined)).toBe('—');
		expect(formatRate(Number.NaN)).toBe('—');
	});

	it('renders a measured idle process as zero, which is a different statement', () => {
		expect(formatRate(0)).toBe('0 B/s');
		expect(formatRate(null)).not.toBe(formatRate(0));
	});

	it('renders a real rate in units a person reads', () => {
		expect(formatRate(10 * 1024 * 1024)).toBe('10 MB/s');
		expect(formatRate(1536)).toBe('1.5 kB/s');
	});
});

describe('formatFdCount', () => {
	it('keeps the same distinction: none is not zero', () => {
		expect(formatFdCount(null)).toBe('—');
		expect(formatFdCount(undefined)).toBe('—');
		expect(formatFdCount(0)).toBe('0');
	});
});

describe('the measured columns', () => {
	it('says how much of the machine could actually be measured', () => {
		// The count of what cannot be seen belongs on screen, not in a tooltip: a column of
		// dashes with no explanation reads as a broken feature.
		show({
			io: { 2000: rate(1024 * 1024, 0) },
			fds: { 2000: 12 },
			has_io_baseline: true,
			processes_total: 395,
			processes_measured: 109,
		});

		expect(screen.getByText(/measured for 109 of 395 processes/)).toBeTruthy();
	});

	it('says the rate is not there yet rather than showing zeroes on the first reading', () => {
		show({
			io: {},
			fds: { 2000: 12 },
			has_io_baseline: false,
			processes_total: 395,
			processes_measured: 109,
		});

		expect(screen.getByText(/appears after the next refresh/)).toBeTruthy();
	});

	it('sums a group whose processes could all be measured, unmarked', () => {
		// `fds` still fixtures — the backend keeps sending it — but Phase 30 removed the FDs
		// column from the table, so there is no longer a rendered "20" to check for.
		show({
			io: { 2000: rate(1024 * 1024, 0), 2001: rate(0, 1024 * 1024) },
			fds: { 2000: 12, 2001: 8 },
			has_io_baseline: true,
			processes_total: 2,
			processes_measured: 2,
		});

		expect(screen.getAllByText('2.0 MB/s').length).toBeGreaterThan(0);
		expect(screen.queryByText('*')).toBeNull();
	});

	it('marks a group only half of which could be measured', () => {
		// The number is real but it is not the application's total, and presenting it as one
		// would understate whichever process the kernel refused. Only one partial marker now:
		// Disk I/O is the sole measured column left since Phase 30 dropped FDs.
		show({
			io: { 2000: rate(1024 * 1024, 0) },
			fds: { 2000: 12 },
			has_io_baseline: true,
			processes_total: 2,
			processes_measured: 1,
		});

		// Phase 61C: counted in the table — the note under it repeats the mark to explain it.
		expect(document.querySelectorAll('td .mark')).toHaveLength(1);
		expect(screen.getByRole('complementary', { name: 'Notes' })).toHaveTextContent(/covers only the processes/);
	});

	it('shows a dash for a group nothing could be read for', () => {
		show({
			io: {},
			fds: {},
			has_io_baseline: true,
			processes_total: 2,
			processes_measured: 0,
		});

		expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
	});

	it('renders without metrics at all, because they are optional detail', () => {
		show(null);

		expect(screen.getByText(/has not been measured yet/)).toBeTruthy();
		expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
	});

	it('does not offer sorting by a column that is mostly permission', () => {
		// Ordering by a column three quarters of which is missing ranks by who owns what, not
		// by what is busy.
		show({
			io: { 2000: rate(1024, 0) },
			fds: { 2000: 12 },
			has_io_baseline: true,
			processes_total: 2,
			processes_measured: 1,
		});

		expect(screen.queryByRole('button', { name: /Disk I\/O/ })).toBeNull();
		expect(screen.getByText('Disk I/O')).toBeTruthy();
	});
});
