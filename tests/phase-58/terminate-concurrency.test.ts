/**
 * Phase 58 — `terminate()` fires its `terminate_process` calls concurrently.
 *
 * `tests/phase-43/process-refresh-controller.test.ts` already covers `terminate()`'s call
 * shape and its success/error toast behaviour; both keep passing unchanged after this phase,
 * since `Promise.allSettled` over a `.map()` still issues each `invoke` call synchronously,
 * in target order, before any of them settles. What that file does not (and did not need to,
 * before this phase) cover is the actual behaviour Phase 58 changed: a sequential
 * `for...await` loop would never call `invoke` for a second target while the first target's
 * call was still pending. This file proves the replacement does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupedProcess, ProcessListing, ProcessMetrics } from '../../src/lib/types';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { processRefresh } = await import('../../src/lib/stores/processRefresh.svelte');
const { toasts } = await import('../../src/lib/toasts.svelte');

function listing(marker: number): ProcessListing {
	return {
		groups: [],
		current_uid: marker,
		has_inexact_memory: false,
		has_cpu_baseline: true,
		boot_time_epoch: 0,
		ticks_per_second: 100,
		system: null
	};
}

function metrics(processesTotal: number): ProcessMetrics {
	return {
		io: {},
		fds: {},
		has_io_baseline: true,
		processes_total: processesTotal,
		processes_measured: processesTotal
	};
}

function groupedProcess(pid: number): GroupedProcess {
	return {
		pid,
		ppid: 1,
		label: 'main',
		uid: 1000,
		start_time: 1234,
		memory_kilobytes: 1000,
		memory_exact: true,
		exe: '/usr/bin/example',
		cpu_percent: null,
		threads: 1
	};
}

beforeEach(() => {
	vi.useFakeTimers();
	invoke.mockReset();
	toasts.toasts = [];
});

afterEach(() => {
	processRefresh.stop();
	vi.useRealTimers();
});

describe('processRefresh (Phase 58): terminate() runs its targets concurrently', () => {
	it('fires every terminate_process call before any of them resolves', async () => {
		const started: number[] = [];
		let resolveFirst!: (value: null) => void;
		const pending = new Promise<null>((resolve) => {
			resolveFirst = resolve;
		});

		invoke.mockImplementation((command: string, args?: { pid: number }) => {
			if (command === 'terminate_process') {
				started.push(args!.pid);
				return args!.pid === 111 ? pending : Promise.resolve(null);
			}
			if (command === 'list_applications') return Promise.resolve(listing(9));
			if (command === 'process_metrics') return Promise.resolve(metrics(0));
			return Promise.resolve(null);
		});

		const done = processRefresh.terminate([groupedProcess(111), groupedProcess(222)], false);

		// Both calls are already on the wire even though pid 111's has not settled yet -- a
		// sequential loop could never reach pid 222 at this point.
		expect(started).toEqual([111, 222]);

		resolveFirst(null);
		await done;
		expect(toasts.toasts.some((t) => t.type === 'success')).toBe(true);
	});
});
