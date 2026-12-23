/**
 * Phase 51 — `processRefresh.runOnce()` issues `list_applications` and `process_metrics`
 * together instead of one after the other, since neither reads or writes anything the other
 * touches. This file pins the two properties that change/matter:
 *
 * 1. Both calls are genuinely in flight before either resolves (not just fired back-to-back
 *    with the second one hidden behind an already-resolved first `await`).
 * 2. A `process_metrics` rejection still leaves `listing` populated — the two failure paths
 *    stay independent, exactly as they were when the calls ran sequentially.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('../../src/lib/toasts.svelte', () => ({
	toasts: { error: vi.fn(), success: vi.fn() }
}));

const { processRefresh } = await import('../../src/lib/stores/processRefresh.svelte');

function listing(uid: number) {
	return { current_uid: uid, groups: [] };
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function calls(command: string) {
	return invoke.mock.calls.filter(([name]) => name === command);
}

beforeEach(() => {
	invoke.mockReset();
	processRefresh.stop();
});

describe('processRefresh (Phase 51): list_applications + process_metrics run concurrently', () => {
	it('both round trips are in flight before either has resolved', async () => {
		const list = deferred<unknown>();
		const metrics = deferred<unknown>();

		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') return list.promise;
			if (command === 'process_metrics') return metrics.promise;
			return Promise.resolve(null);
		});

		const run = processRefresh.refresh();

		// Proof of concurrency: process_metrics was already requested even though
		// list_applications has not answered yet — a sequential chain could not have reached it.
		await vi.waitFor(() => expect(calls('process_metrics')).toHaveLength(1));
		expect(calls('list_applications')).toHaveLength(1);

		list.resolve(listing(42));
		metrics.resolve({ per_pid: {} });
		await run;

		expect(processRefresh.listing?.current_uid).toBe(42);
	});

	it('a process_metrics failure does not discard an already-successful listing', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'list_applications') return Promise.resolve(listing(7));
			if (command === 'process_metrics') return Promise.reject(new Error('denied'));
			return Promise.resolve(null);
		});

		await processRefresh.refresh();

		expect(processRefresh.listing?.current_uid).toBe(7);
		expect(processRefresh.metrics).toBeNull();
	});
});
