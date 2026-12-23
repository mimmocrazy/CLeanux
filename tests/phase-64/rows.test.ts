/** Phase 64 — the lists: places that hold still, measures drawn beside their figure, notes, dialogs. */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import AppFlow from '../../src/lib/AppFlow.svelte';
import FootnoteBand from '../../src/lib/FootnoteBand.svelte';
import ProcessList from '../../src/lib/ProcessList.svelte';
import UnitsList from '../../src/lib/UnitsList.svelte';
import type { AppGroup, Unit } from '../../src/lib/types';
import type { AppReading, Reading } from '../../src/lib/viz/flow';
import { dialogCases } from '../phase-61e/fixtures';

const group = (name: string, cpu: number): AppGroup =>
	({
		key: name,
		name,
		icon: null,
		icon_data_uri: null,
		origin: { kind: 'deb' },
		signal: 'exe_path',
		processes: [{ pid: name.charCodeAt(0), ppid: 1, label: name, uid: 1000, start_time: 1, memory_kilobytes: 1000, memory_exact: true, exe: '/usr/bin/x', cpu_percent: cpu, threads: 1 }],
		memory_kilobytes: 1000,
		memory_exact: true,
		is_system: false,
		cpu_percent: cpu,
		started_ticks: 1,
		threads: 1
	}) as unknown as AppGroup;

const listing = (groups: AppGroup[]) => ({ groups, current_uid: 1000, has_inexact_memory: false, has_cpu_baseline: true, boot_time_epoch: 1, ticks_per_second: 100, system: null });

describe('a table that is read again every two seconds', () => {
	const props = (groups: AppGroup[]) => ({
		listing: listing(groups),
		search: '',
		sortColumn: 'cpu',
		sortDescending: true,
		showSystem: false,
		systemOverrides: {},
		onSort: vi.fn(),
		onShowSystemChange: vi.fn(),
		onToggleSystemOverride: vi.fn(),
		onTerminate: vi.fn(),
		onDialogOpenChange: vi.fn()
	});
	const order = () => screen.getAllByRole('button', { name: /^More for / }).map((button) => button.getAttribute('aria-label')!.slice(9));

	it('keeps the row under the pointer where it is, with its new figures, until the pointer leaves', async () => {
		const { container, rerender } = render(ProcessList, { props: props([group('Alpha', 9), group('Beta', 3)]) as never });
		expect(order()).toEqual(['Alpha', 'Beta']);
		const table = container.querySelector('table')!;
		await fireEvent.pointerOver(table.querySelector('tbody tr')!);
		await rerender(props([group('Alpha', 1), group('Beta', 30)]) as never);
		expect(order()).toEqual(['Alpha', 'Beta']);
		expect(table.textContent).toContain('30');
		await fireEvent.pointerLeave(table);
		expect(order()).toEqual(['Beta', 'Alpha']);
	});
});

describe('the stream in words', () => {
	const app = (name: string, cpu: number | null): AppReading => ({ name, cpu, kilobytes: 2 * 1024 * 1024, system: false });
	const reading = (at: number, cpu: number | null): Reading => ({ at, hasCpu: cpu !== null, apps: new Map([['a', app('Alpha', cpu)]]) });
	const props = (readings: Reading[], more = {}) => ({ readings, named: ['a'], tones: new Map([['a', 'blue']]), metric: 'cpu', onMetric: vi.fn(), every: 2, onEvery: vi.fn(), ...more });

	it('says who is using the machine, from the last reading', () => {
		render(AppFlow, { props: props(Array.from({ length: 7 }, (_, i) => reading(i * 5_000, i === 6 ? 12 : 5))) as never });
		expect(screen.getByRole('heading', { level: 2 }).textContent).toMatch(/^12.*CPU, mostly Alpha$/);
		expect(screen.getByText('The last 30 seconds, by app.')).toBeTruthy();
	});

	it('fills the picture from the first reading, and says it is only now', () => {
		render(AppFlow, { props: props([reading(0, 5)]) as never });
		expect(screen.getByText('Right now, by app.')).toBeTruthy();
	});

	it('does not call an unmeasured processor idle', () => {
		render(AppFlow, { props: props([reading(0, null)]) as never });
		expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Measuring CPU');
	});

	it('keeps the names of the bands in one place, whatever is read', async () => {
		const readings = Array.from({ length: 7 }, (_, i) => reading(i * 2_000, 5 + i));
		const { container, rerender } = render(AppFlow, { props: props(readings) as never });
		const names = () => [...container.querySelectorAll<HTMLElement>('.flow .name')];
		const before = names();
		expect(before.map((name) => name.textContent)).toEqual(['Alpha', 'Everything else']);

		await rerender(props([...readings, reading(14_000, 60)]) as never);
		expect(names()).toEqual(before);
		// Only their height may change: anything sideways is a name that jumps.
		for (const name of names()) {
			expect(name.style.left).toBe('');
			expect(name.style.transform).not.toMatch(/translate(3d|X)?\(|matrix/);
		}
	});

	it('claims one reading when there is only one, and offers more', async () => {
		const given = props([reading(0, 5)], { every: 0 });
		render(AppFlow, { props: given as never });
		expect(screen.getByText(/One reading, taken when you refresh/)).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Read every 2 seconds' }));
		expect(given.onEvery).toHaveBeenCalledWith(2);
	});
});

describe('boot times', () => {
	const unit = (id: string, activation_ms: number | null): Unit =>
		({ id, description: '', scope: 'system', state: 'enabled', active: false, fragment_path: '/x', activation_ms, triggered_by: [], required_by: [], protected: false }) as unknown as Unit;

	it('are bars against the slowest, and nothing where none was measured', () => {
		const { container } = render(UnitsList, {
			props: { title: 'Services', subtitle: '', units: [unit('slow', 4000), unit('quick', 1000), unit('never', null)], needsAuthentication: true, onRequestChange: () => {} } as never
		});
		const bar = (id: string) => [...container.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(id))?.querySelector<HTMLElement>('.took span')?.style.inlineSize;
		expect([bar('slow'), bar('quick'), bar('never')]).toEqual(['100%', '25%', undefined]);
	});
});

describe('notes at the foot of a page', () => {
	it('leave room for a marker only when one of them has it', () => {
		const plain = render(FootnoteBand, { props: { notes: [{ mark: '', text: 'One.' }] } });
		expect(plain.container.querySelector('.mark')).toBeNull();
		plain.unmount();
		const marked = render(FootnoteBand, { props: { notes: [{ mark: '1', text: 'One.' }, { mark: '', text: 'Two.' }] } });
		expect(marked.container.querySelectorAll('.mark')).toHaveLength(2);
	});
});

describe('a confirmation', () => {
	it.each(dialogCases())('$name starts on Cancel, so a stray key does nothing', ({ component, props }) => {
		render(component, { props: props as never });
		expect(document.activeElement).toBe(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
	});
});

describe('reading every two seconds', () => {
	it('is the default on both sides', () => {
		const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
		expect(read('src/lib/stores/preferences.svelte.ts')).toMatch(/refresh_seconds: 2\b/);
		expect(read('src-tauri/src/preferences.rs')).toMatch(/refresh_seconds: 2\b/);
	});
});
