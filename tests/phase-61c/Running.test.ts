/**
 * Phase 61C — the Running table at mockup fidelity.
 *
 * The row grammar changed (ghost Quit plus an overflow menu, revealed on hover or focus, and an
 * optional flat process list), so these pin what that grammar must still guarantee: the verbs
 * are hidden from the eye, never from assistive technology; every destructive path still ends in
 * the confirmation dialog; and an unmeasured reading is a dash with its reason, never a zero.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import ProcessList from '../../src/lib/ProcessList.svelte';
import type { AppGroup, ProcessListing, ProcessMetrics, SortColumn } from '../../src/lib/types';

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

function props(groups: AppGroup[] = [group()], extra: Record<string, unknown> = {}) {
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
		onDialogOpenChange: vi.fn(),
		...extra
	};
}

const STYLE = (() => {
	const source = readFileSync(join(process.cwd(), 'src/lib/ProcessList.svelte'), 'utf8');
	return source.slice(source.indexOf('<style>'));
})();

describe('row verbs: hidden from the eye at rest, never from assistive technology', () => {
	it('exposes Quit and the overflow trigger as named buttons on every row', () => {
		render(ProcessList, props());

		expect(screen.getByRole('button', { name: 'Quit' })).toBeTruthy();
		const more = screen.getByRole('button', { name: 'More for Thing' });
		expect(more.getAttribute('aria-haspopup')).toBe('menu');
		expect(more.getAttribute('aria-expanded')).toBe('false');
	});

	it('are always there, muted: a verb nobody can see is a verb nobody finds', () => {
		// Phase 64 replaces the hover reveal, which hid Quit from touch, from a screenshot and
		// from anyone who had not already moved the pointer over a row.
		const rest = STYLE.match(/^\t\.row-verbs\s*\{([^}]*)\}/m)?.[1] ?? '';
		expect(rest).not.toMatch(/opacity:\s*0|display:\s*none|visibility:\s*hidden/);
		expect(STYLE.match(/^\t\.row-verbs \.btn\s*\{([^}]*)\}/m)?.[1]).toMatch(/color:\s*var\(--color-ink-muted\)/);
	});

	it('take full ink on hover, on keyboard focus within the row, and while its menu is open', () => {
		expect(STYLE).toMatch(
			/tr:hover \.row-verbs \.btn,\s*tr:focus-within \.row-verbs \.btn,\s*tr\.menu-open \.row-verbs \.btn\s*\{[^}]*color:\s*var\(--color-ink\)/
		);
	});
});

describe('the overflow menu', () => {
	it('lists show processes, the list override and Force quit', async () => {
		render(ProcessList, props());

		await fireEvent.click(screen.getByRole('button', { name: 'More for Thing' }));

		const menu = screen.getByRole('menu', { name: 'More for Thing' });
		const items = within(menu)
			.getAllByRole('menuitem')
			.map((item) => item.textContent?.trim());
		expect(items).toEqual(['Show processes', 'Move to the system list', 'Force quit…']);
	});

	it('closes on Escape and hands focus back to its trigger', async () => {
		render(ProcessList, props());
		const trigger = screen.getByRole('button', { name: 'More for Thing' });

		await fireEvent.click(trigger);
		await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

		expect(screen.queryByRole('menu')).toBeNull();
		expect(document.activeElement).toBe(trigger);
	});

	it('Force quit… opens the dialog with force already ticked, and still needs a confirm', async () => {
		const p = props();
		render(ProcessList, p);

		await fireEvent.click(screen.getByRole('button', { name: 'More for Thing' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Force quit…' }));

		// Nothing has been sent yet: the menu item only opens the confirmation.
		expect(p.onTerminate).not.toHaveBeenCalled();
		const dialog = screen.getByRole('dialog');
		expect((within(dialog).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Force quit' }));
		expect(p.onTerminate).toHaveBeenCalledTimes(1);
		expect(p.onTerminate.mock.calls[0][1]).toBe(true);
	});

	it('plain Quit opens the same dialog with force unticked', async () => {
		const p = props();
		render(ProcessList, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Quit' }));

		expect(p.onTerminate).not.toHaveBeenCalled();
		const dialog = screen.getByRole('dialog');
		expect((within(dialog).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
		expect(within(dialog).getByRole('button', { name: 'Quit' })).toBeTruthy();
	});
});

describe('Group by app off: one row per process', () => {
	const groups = [
		group(),
		group({
			key: 'desktop:org.example.Other',
			name: 'Other',
			processes: [proc(300, 'other')],
			memory_kilobytes: 100_000
		})
	];

	it('names the last numeric column PID and renders a row per process', () => {
		const { container } = render(ProcessList, props(groups, { grouped: false }));

		const heads = [...container.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
		expect(heads).toContain('PID');
		expect(heads).not.toContain('Processes');
		expect(container.querySelectorAll('tbody:not(.system) > tr')).toHaveLength(3);
		expect(container.querySelector('button.disclose')).toBeNull();
	});

	it('finds a process by its pid', () => {
		const { container } = render(ProcessList, props(groups, { grouped: false, search: '300' }));

		const rows = container.querySelectorAll('tbody:not(.system) > tr');
		expect(rows).toHaveLength(1);
		expect(rows[0].querySelector('.pid')?.textContent).toBe('300');
	});

	it('still routes Quit on a process row through the dialog, for that process only', async () => {
		const p = props(groups, { grouped: false, search: '101' });
		render(ProcessList, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Quit' }));
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Quit' }));

		expect(p.onTerminate).toHaveBeenCalledTimes(1);
		expect(p.onTerminate.mock.calls[0][0].map((target: { pid: number }) => target.pid)).toEqual([101]);
	});
});

describe('unmeasured disk I/O is a dash with its reason, never a zero', () => {
	it('shows a faint dash and says why in footnote 1 when nothing has been measured', () => {
		const { container } = render(ProcessList, props([group()], { metrics: null }));

		const io = container.querySelector('tr.group td.io .figure')!;
		expect(io.textContent?.trim()).toBe('—');
		expect(io.classList.contains('unknown')).toBe(true);

		const notes = screen.getByRole('complementary', { name: 'Notes' });
		expect(notes.textContent).toContain('Disk I/O has not been measured yet.');
	});

	it('explains the missing baseline on the first reading', () => {
		const metrics: ProcessMetrics = {
			io: {},
			fds: {},
			has_io_baseline: false,
			processes_total: 2,
			processes_measured: 0
		};
		render(ProcessList, props([group()], { metrics }));

		expect(screen.getByRole('complementary', { name: 'Notes' }).textContent).toContain(
			'a rate only exists between two readings'
		);
	});
});
