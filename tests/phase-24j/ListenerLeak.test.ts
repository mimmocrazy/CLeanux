/**
 * Phase 24J — CRIT-2: the Tauri listener leak on a fast unmount.
 *
 * `DockerView.svelte` and `LogDrawer.svelte` each register their `listen()` subscriptions
 * inside an async IIFE started from `onMount`. Before this phase, the shape was:
 *
 * ```js
 * unlisten = await listen('docker://stats', handler);
 * if (gone) return;             // registers but never releases what it just registered
 * ```
 *
 * If the component unmounts while `listen()` is still pending, the synchronous cleanup
 * function returned from `onMount` runs *before* that assignment: it reads `unlisten`, finds
 * it still `null`, and its `unlisten?.()` call is a no-op. Once the promise later resolves and
 * assigns the real function, nothing is left to call it — the subscription leaks for the rest
 * of the session, once per fast unmount.
 *
 * These tests use a controllable, externally-resolved promise in place of the existing
 * suites' `Promise.resolve(unlisten)` mock (see `tests/phase-9/DockerView.test.ts` and
 * `tests/phase-9/LogDrawer.test.ts`) — the immediate-resolve mock can never observe this race,
 * since `listen()` always settles before unmount has a chance to run. The already-passing,
 * non-racing teardown path (unmount after `listen()` has resolved) stays covered by those two
 * Phase 9 suites; it is not repeated here.
 */
import { render } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args),
}));

interface PendingListen {
	name: string;
	resolve: (unlisten: () => void) => void;
}

let pending: PendingListen[] = [];

vi.mock('@tauri-apps/api/event', () => ({
	listen: (name: string) =>
		new Promise((resolve) => {
			pending.push({ name, resolve });
		}),
}));

const DockerView = (await import('../../src/lib/DockerView.svelte')).default;
const LogDrawer = (await import('../../src/lib/LogDrawer.svelte')).default;

/** Lets every microtask queued so far — including chained `await`s inside the components —
 *  run to completion before the test inspects anything. */
function flush() {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Resolves the next-registered `listen()` call by event name, with a fresh mock `unlisten`. */
function resolveListen(name: string): ReturnType<typeof vi.fn> {
	const index = pending.findIndex((entry) => entry.name === name);
	if (index === -1) {
		throw new Error(`no pending listen('${name}') call to resolve`);
	}
	const [entry] = pending.splice(index, 1);
	const unlisten = vi.fn();
	entry.resolve(unlisten);
	return unlisten;
}

const CONTAINER = {
	id: 'aaaaaaaaaaaabbbb',
	name: 'shop-web-1',
	image: 'nginx:alpine',
	state: 'running' as const,
	status: 'Up 2 hours',
	ports: [],
	project: 'shop',
	service: 'web',
	created_epoch: 1_700_000_000,
};

beforeEach(() => {
	pending = [];
	invoke.mockReset();
	invoke.mockResolvedValue(undefined);
	resetScanStores();
});

describe('DockerView, unmounted before listen() settles', () => {
	it('unlistens as soon as the subscription arrives instead of dropping it', async () => {
		const { unmount } = render(DockerView);

		// The tab is gone before `listen('docker://stats', ...)` has resolved — `unlisten`
		// inside the component is still `null` at this point.
		unmount();
		await flush();

		const unlistenStats = resolveListen('docker://stats');
		await flush();

		expect(unlistenStats).toHaveBeenCalledTimes(1);
	});
});

describe('LogDrawer, unmounted before either listen() settles', () => {
	function mount() {
		return render(LogDrawer, { props: { container: CONTAINER, onClose: () => {} } });
	}

	it('unlistens both subscriptions instead of dropping them', async () => {
		const { unmount } = mount();

		// Gone before `listen('docker://log', ...)` — the first of the two sequential
		// `await`s — has resolved.
		unmount();
		await flush();

		const unlistenLog = resolveListen('docker://log');
		await flush();

		// The IIFE has now moved on to its second `await listen('docker://stream-ended', ...)`,
		// which only started after the first one settled — this is the same drawer still
		// closed, still with nothing released yet.
		const unlistenEnd = resolveListen('docker://stream-ended');
		await flush();

		expect(unlistenLog).toHaveBeenCalledTimes(1);
		expect(unlistenEnd).toHaveBeenCalledTimes(1);
		// And the leftover work the old code would have gone on to do — reading the actual
		// container logs from a drawer nobody can see any more — never ran.
		expect(invoke).not.toHaveBeenCalledWith('follow_container_logs', { id: CONTAINER.id });
	});
});
