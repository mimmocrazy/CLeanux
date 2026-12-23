/**
 * Phase 24C put Memory ahead of CPU in the Applications table. Phase 61C reversed that order:
 * the Running mockup the user signed off reads CPU, then Memory, then Disk I/O, the same order
 * as the Home instrument strip. What this file still pins is that the order is the same
 * everywhere the two appear: the header row, each application's row, and an expanded
 * application's individual processes. Disk I/O, the one unsortable measured column, still sits
 * right after both metric columns.
 */
import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import ProcessList from '../../src/lib/ProcessList.svelte';
import type { AppGroup, ProcessListing, SortColumn } from '../../src/lib/types';

function proc(pid: number, label: string, overrides = {}) {
	return {
		pid,
		ppid: 1,
		label,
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
		processes: [proc(100, 'main'), proc(101, 'worker')],
		memory_kilobytes: 200_000,
		memory_exact: true,
		is_system: false,
		cpu_percent: 4.5,
		started_ticks: 60_000,
		threads: 12,
		...overrides
	};
}

function props(groups: AppGroup[] = [group()]) {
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

function headers(dom: HTMLElement): string[] {
	return [...dom.querySelectorAll('thead th')].map((h) => h.textContent?.trim() ?? '');
}

function follows(first: Element, second: Element): boolean {
	return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe('the header names CPU before Memory', () => {
	it('renders the CPU header ahead of the Memory header', () => {
		const { container: dom } = render(ProcessList, props());

		// The active sort column carries an arrow icon, so match by prefix.
		const labels = headers(dom);
		const cpuIndex = labels.findIndex((label) => label.startsWith('CPU'));
		const memoryIndex = labels.findIndex((label) => label.startsWith('Memory'));

		expect(cpuIndex).toBeGreaterThanOrEqual(0);
		expect(memoryIndex).toBeGreaterThan(cpuIndex);
	});

	it('puts Disk I/O immediately after both metric columns', () => {
		const { container: dom } = render(ProcessList, props());

		const labels = headers(dom);
		const memoryIndex = labels.findIndex((label) => label.startsWith('Memory'));

		expect(labels[memoryIndex + 1]).toMatch(/^Disk I\/O/);
	});
});

describe('an application row shows CPU before Memory', () => {
	it('renders the CPU figure before the Memory figure', () => {
		const { container: dom } = render(ProcessList, props());

		const row = dom.querySelector('tr.group')!;
		const cpu = row.querySelector('.figure.cpu');
		const memory = row.querySelector('.figure.memory');

		expect(cpu).not.toBeNull();
		expect(memory).not.toBeNull();
		expect(follows(cpu!, memory!)).toBe(true);
	});

	it('keeps the same order in an expanded process row', async () => {
		const { container: dom } = render(ProcessList, props());

		await fireEvent.click(dom.querySelector('button.disclose')!);

		const processRow = dom.querySelector('tr.process')!;
		const cpu = processRow.querySelector('.figure.cpu');
		const memory = processRow.querySelector('.figure.memory');

		expect(cpu).not.toBeNull();
		expect(memory).not.toBeNull();
		expect(follows(cpu!, memory!)).toBe(true);
	});
});
