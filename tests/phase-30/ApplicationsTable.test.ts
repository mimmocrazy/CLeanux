/**
 * Phase 30 — Task 1b: the Applications table drops Fds, Threads and Procs as noise, and a
 * single-process group can no longer be expanded.
 *
 * The legacy suites this touched (`tests/phase-1`, `phase-7`, `phase-19d`, `phase-21b`,
 * `phase-22c`, `phase-23d`, `phase-24c`, `phase-24f`, `phase-24i`) were updated in place to stop
 * asserting on columns that no longer exist. This file is the one place that states the new
 * behaviour directly, rather than only as a side effect of fixtures repaired for something else.
 */
import { fireEvent, render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import ProcessList from '../../src/lib/ProcessList.svelte';
import type { AppGroup, GroupedProcess, ProcessListing, SortColumn } from '../../src/lib/types';

const SOURCE = readFileSync(join(process.cwd(), 'src/lib/ProcessList.svelte'), 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

function member(pid: number, overrides: Partial<GroupedProcess> = {}): GroupedProcess {
	return {
		pid,
		ppid: 1,
		label: `worker-${pid}`,
		uid: 1000,
		start_time: 1000 + pid,
		memory_kilobytes: 100_000,
		memory_exact: true,
		exe: '/usr/bin/thing',
		cpu_percent: 1.5,
		threads: 6,
		...overrides
	};
}

function group(overrides: Partial<AppGroup> = {}): AppGroup {
	return {
		key: 'desktop:com.example.Thing',
		name: 'Thing',
		icon: null,
		icon_data_uri: null,
		origin: { kind: 'deb' },
		signal: 'exe_path',
		processes: [member(100), member(101)],
		memory_kilobytes: 200_000,
		memory_exact: true,
		is_system: false,
		cpu_percent: 4.5,
		started_ticks: 60_000,
		threads: 12,
		...overrides
	};
}

function props(groups: AppGroup[]) {
	const listing: ProcessListing = {
		groups,
		current_uid: 1000,
		has_inexact_memory: false,
		has_cpu_baseline: true,
		boot_time_epoch: 1_784_711_569,
		ticks_per_second: 100,
		system: null
	};

	return {
		listing,
		search: '',
		sortColumn: 'memory' as SortColumn,
		sortDescending: true,
		showSystem: false,
		systemOverrides: {} as Record<string, boolean>,
		onSort: vi.fn(),
		onShowSystemChange: vi.fn(),
		onToggleSystemOverride: vi.fn(),
		onTerminate: vi.fn(),
		onDialogOpenChange: vi.fn()
	};
}

describe('Fds, Threads and Procs are gone, not just relabelled', () => {
	it('never renders a header for any of the three', () => {
		const { container } = render(ProcessList, props([group()]));
		const headerText = [...container.querySelectorAll('.header')].map((h) =>
			h.textContent?.trim()
		);
		expect(headerText).not.toContain('FDs');
		expect(headerText).not.toContain('Threads');
		expect(headerText).not.toContain('Procs');
	});

	it('never renders a .fds, .threads or .count cell on the group row or an expanded process', async () => {
		const { container } = render(ProcessList, props([group()]));
		await fireEvent.click(container.querySelector('button.disclose') as HTMLElement);

		for (const selector of ['.fds', '.threads', '.count']) {
			expect(container.querySelector(selector)).toBeNull();
		}
	});

	it('declares no grid track for any of the three columns', () => {
		for (const track of ['--col-fds', '--col-threads', '--col-processes']) {
			expect(STYLE).not.toContain(`${track}:`);
		}
	});
});

// Phase 61C (Running mockup): a single-process group gets no disclosure control at all — an
// aligned blank stands where the chevron would be — rather than a disabled button explaining
// itself. The truth is unchanged: there is nothing to expand, so nothing offers to.
describe('a single-process group cannot be expanded', () => {
	it('renders no disclosure control, only the aligned blank', () => {
		const { container } = render(ProcessList, props([group({ processes: [member(100)] })]));
		expect(container.querySelector('button.disclose')).toBeNull();
		expect(container.querySelector('tr.group .disclose-space')).not.toBeNull();
	});

	it('shows no process sub-rows', () => {
		const { container } = render(ProcessList, props([group({ processes: [member(100)] })]));
		expect(container.querySelector('tr.process')).toBeNull();
	});
});

describe('a group with more than one process keeps expanding', () => {
	it('offers the disclosure control, named by its process count and application', () => {
		const { container } = render(ProcessList, props([group()]));
		const disclose = container.querySelector('button.disclose') as HTMLElement;
		expect(disclose.getAttribute('aria-label')).toMatch(/^Show the 2 processes of /);
		expect(disclose.getAttribute('aria-expanded')).toBe('false');
	});

	it('still expands to reveal its processes on click', async () => {
		const { container } = render(ProcessList, props([group()]));
		await fireEvent.click(container.querySelector('button.disclose') as HTMLElement);
		expect(container.querySelectorAll('tr.process')).toHaveLength(2);
		expect(container.querySelector('button.disclose')?.getAttribute('aria-expanded')).toBe('true');
	});
});
