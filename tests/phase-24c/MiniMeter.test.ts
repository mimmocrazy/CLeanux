/**
 * Phase 24C gave the Applications table's per-row CPU/Memory mini-meters an identity hue at
 * rest, flipping to `--load-critical` past 85% (`.cpu-bar .fill`, `.mem-bar .fill`, `.hot`).
 *
 * Phase 24F removed the meters entirely rather than recolouring them again: user testing of the
 * running app found the bars themselves — not their colour — were the busy, unpleasant part of
 * this table, and asked for plain neutral text with the table's colour moved to a hover wash
 * instead (see `tests/phase-24f/RowHoverTint.test.ts`). This file is rewritten in place, not
 * replaced or dropped, to keep pinning what actually changed: the bars and their `.hot` class
 * are gone; the one alarm they carried survives, now on the text colour directly.
 */
import { fireEvent, render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import ProcessList from '../../src/lib/ProcessList.svelte';
import type { AppGroup, ProcessListing, SortColumn, SystemSummary } from '../../src/lib/types';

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
		processes: [proc(100, 'main')],
		memory_kilobytes: 200_000,
		memory_exact: true,
		is_system: false,
		cpu_percent: 4.5,
		started_ticks: 60_000,
		threads: 4,
		...overrides
	};
}

function system(overrides: Partial<SystemSummary> = {}): SystemSummary {
	return {
		memory_total_kilobytes: 16_000_000,
		memory_available_kilobytes: 8_000_000,
		swap_total_kilobytes: 2_000_000,
		swap_used_kilobytes: 0,
		memory_cached_kilobytes: 4_000_000,
		memory_free_kilobytes: 4_000_000,
		load_average: [0.5, 0.4, 0.3],
		core_count: 8,
		nr_threads: 320,
		...overrides
	};
}

function props(groups: AppGroup[], sys: ProcessListing['system'] = null) {
	const listing: ProcessListing = {
		groups,
		current_uid: 1000,
		has_inexact_memory: false,
		has_cpu_baseline: true,
		boot_time_epoch: 1_784_711_569,
		ticks_per_second: 100,
		system: sys
	};

	return {
		listing,
		search: '',
		sortColumn: 'memory' as SortColumn,
		sortDescending: true,
		showSystem: false,
		systemOverrides: {} as Record<string, boolean>,
		onSort: () => {},
		onShowSystemChange: () => {},
		onToggleSystemOverride: () => {},
		onTerminate: () => {},
		onDialogOpenChange: () => {}
	};
}

const SOURCE = readFileSync(join(process.cwd(), 'src/lib/ProcessList.svelte'), 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

// Phase 61C brought a meter back beside each CPU and Memory figure (`.meter`, per the Running
// mockup) — scaled to the whole machine, never to the busiest row, and carrying no load colour.
// The old 24C bars below stay gone; the alarm rules after them are unchanged.
describe('the per-row mini-meters are gone', () => {
	it('renders no .bar, .cpu-bar or .mem-bar for a group row', () => {
		const { container } = render(ProcessList, props([group({ cpu_percent: 91 })]));
		expect(container.querySelectorAll('.bar')).toHaveLength(0);
		expect(container.querySelectorAll('.cpu-bar')).toHaveLength(0);
		expect(container.querySelectorAll('.mem-bar')).toHaveLength(0);
	});

	it('no longer declares .bar, .cpu-bar or .mem-bar rules in the stylesheet', () => {
		expect(STYLE).not.toMatch(/\.cpu-bar/);
		expect(STYLE).not.toMatch(/\.mem-bar/);
		expect(STYLE).not.toMatch(/^\t\.bar\s*\{/m);
	});
});

describe('CPU and memory stay neutral text below the alarm boundary', () => {
	it('carries no inline colour for a group row under 85%', () => {
		const { container } = render(ProcessList, props([group({ cpu_percent: 4.5 })]));
		const cpu = container.querySelector('tr.group .figure.cpu') as HTMLElement;
		expect(cpu.style.color).toBe('');
	});

	it('carries no inline colour for memory under 85% of total', () => {
		const { container } = render(
			ProcessList,
			props(
				[group({ memory_kilobytes: 1_000_000 })],
				system({ memory_total_kilobytes: 16_000_000 })
			)
		);
		const memory = container.querySelector('tr.group .figure.memory') as HTMLElement;
		expect(memory.style.color).toBe('');
	});
});

describe('the one alarm that survives: --load-critical past 85%', () => {
	it('colours the CPU figure once that row crosses 85%', () => {
		const { container } = render(ProcessList, props([group({ cpu_percent: 91 })]));
		const cpu = container.querySelector('tr.group .figure.cpu') as HTMLElement;
		expect(cpu.style.color).toBe('var(--load-critical)');
	});

	it('colours the memory figure once its share of total memory crosses 85%', () => {
		const { container } = render(
			ProcessList,
			props(
				[group({ memory_kilobytes: 9_000_000 })],
				system({ memory_total_kilobytes: 10_000_000 })
			)
		);
		const memory = container.querySelector('tr.group .figure.memory') as HTMLElement;
		expect(memory.style.color).toBe('var(--load-critical)');
	});

	it('leaves memory uncoloured when total memory is unknown', () => {
		// memoryPercent() returns null without a system total — the alarm has no reading to
		// compare against, so it must default to unlit rather than guessing.
		const { container } = render(
			ProcessList,
			props([group({ memory_kilobytes: 9_000_000 })], null)
		);
		const memory = container.querySelector('tr.group .figure.memory') as HTMLElement;
		expect(memory.style.color).toBe('');
	});

	it('applies to an expanded sub-process row exactly the same way', async () => {
		// Two processes: a single-process group can no longer be expanded at all (Phase 30), and
		// this test is specifically about what an *expanded* row looks like.
		const { container } = render(
			ProcessList,
			props(
				[
					group({
						processes: [
							proc(100, 'main', { cpu_percent: 91, memory_kilobytes: 9_000_000 }),
							proc(101, 'helper')
						]
					})
				],
				system({ memory_total_kilobytes: 10_000_000 })
			)
		);

		await fireEvent.click(container.querySelector('button.disclose') as HTMLElement);

		const subRow = container.querySelector('tr.process') as HTMLElement;
		const cpu = subRow.querySelector('.cpu') as HTMLElement;
		const memory = subRow.querySelector('.memory') as HTMLElement;
		expect(cpu.style.color).toBe('var(--load-critical)');
		expect(memory.style.color).toBe('var(--load-critical)');
	});
});
