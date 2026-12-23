/**
 * Phase 59 — bulk-select and bulk-remove in the live container list.
 *
 * `tests/phase-9/DockerView.test.ts` already covers the tab end to end for the reclaimable-
 * resources card's own bulk removal and every per-row lifecycle action; this file adds the one
 * thing that suite predates: a selection toolbar over `StackList` itself, wired to a new
 * `KeyedSelection` instance keyed by container id, and a confirm dialog that removes every
 * selected container concurrently — the same `Promise.allSettled` shape Phase 58 gave
 * `processRefresh.terminate()`.
 *
 * Three things are pinned here:
 * - Only a `deletable` container (created/exited/dead) can be selected at all — a running one's
 *   checkbox stays disabled, exactly like its per-row Delete button already was.
 * - "Select all deletable" selects exactly the deletable containers, nothing running, and shows
 *   indeterminate rather than checked when only some of them are picked.
 * - Every selected container's `remove_container` call is on the wire before any of them
 *   resolves — not a sequential loop — and a partial failure is reported as an error naming the
 *   first one, not swallowed behind the refresh that follows.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args)
}));

type Handler = (event: { payload: unknown }) => void;
const handlers = new Map<string, Handler[]>();
const unlisten = vi.fn();

vi.mock('@tauri-apps/api/event', () => ({
	listen: (name: string, handler: Handler) => {
		handlers.set(name, [...(handlers.get(name) ?? []), handler]);
		return Promise.resolve(unlisten);
	}
}));

const DockerView = (await import('../../src/lib/DockerView.svelte')).default;

const READY = {
	availability: 'ready',
	socket: '/var/run/docker.sock',
	api_version: '1.43',
	supported: true,
	message: null,
	fix_command: null
};

function container(overrides: Partial<Record<string, unknown>> = {}) {
	return {
		id: 'running-1',
		name: 'shop-web-1',
		image: 'nginx:alpine',
		state: 'running',
		status: 'Up 2 hours',
		ports: [],
		project: 'shop',
		service: 'web',
		created_epoch: 1_700_000_000,
		...overrides
	};
}

const RUNNING = container();
const EXITED = container({
	id: 'exited-1',
	name: 'shop-worker-1',
	state: 'exited',
	status: 'Exited (0) 3 hours ago',
	service: 'worker'
});
const DEAD = container({
	id: 'dead-1',
	name: 'standalone-cache',
	state: 'dead',
	status: 'Dead',
	project: null,
	service: null
});

const LISTING = {
	stacks: [
		{ project: 'shop', containers: [RUNNING, EXITED] },
		{ project: null, containers: [DEAD] }
	],
	unreadable: 0
};

const EMPTY_RECLAIMABLE = {
	volumes: [],
	images: [],
	build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 },
	sizes_unknown: 0
};

function respond(overrides: Record<string, unknown> = {}) {
	const answers: Record<string, unknown> = {
		docker_status: READY,
		list_containers: LISTING,
		scan_docker_cleanup: EMPTY_RECLAIMABLE,
		...overrides
	};
	invoke.mockImplementation((command: string, args?: unknown) => {
		const answer = answers[command];
		if (answer instanceof Error) return Promise.reject(answer.message);
		if (typeof answer === 'function') return (answer as (args?: unknown) => Promise<unknown>)(args);
		return Promise.resolve(answer);
	});
}

function calls(command: string) {
	return invoke.mock.calls.filter(([name]) => name === command);
}

beforeEach(() => {
	handlers.clear();
	invoke.mockReset();
	unlisten.mockReset();
	resetScanStores();
});

describe('the container-list selection toolbar', () => {
	it('will not select a running container, only the deletable ones', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop-web-1');

		expect(screen.getByRole('checkbox', { name: /shop-web-1/ })).toBeDisabled();
		expect(screen.getByRole('checkbox', { name: /shop-worker-1/ })).not.toBeDisabled();

		await fireEvent.click(screen.getByRole('checkbox', { name: /shop-worker-1/ }));

		expect(screen.getByText('1 container selected')).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Remove containers…' })).not.toBeDisabled();
	});

	it('selects every deletable container and none of the running ones', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select all deletable containers' }));

		expect(screen.getByText('2 containers selected')).toBeTruthy();
		expect(screen.getByRole('checkbox', { name: /shop-worker-1/ })).toBeChecked();
		expect(screen.getByRole('checkbox', { name: /standalone-cache/ })).toBeChecked();
		expect(screen.getByRole('checkbox', { name: /shop-web-1/ })).not.toBeChecked();
	});

	it('shows indeterminate rather than checked while only some deletable containers are picked', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('checkbox', { name: /shop-worker-1/ }));

		const selectAll = screen.getByRole('checkbox', {
			name: 'Select all deletable containers'
		}) as HTMLInputElement;
		expect(selectAll.indeterminate).toBe(true);
		expect(selectAll.checked).toBe(false);
	});

	it('disables the select-all checkbox and offers no remove verb when nothing is deletable', async () => {
		respond({
			list_containers: { stacks: [{ project: 'shop', containers: [RUNNING] }], unreadable: 0 }
		});
		render(DockerView);
		await screen.findByText('shop-web-1');

		expect(screen.getByRole('checkbox', { name: 'Select all deletable containers' })).toBeDisabled();
		// Phase 61D: with nothing selectable nothing is selected, so the selection bar — and the
		// verb in it — is absent rather than disabled.
		expect(screen.queryByRole('button', { name: 'Remove containers…' })).toBeNull();
	});
});

describe('the bulk-remove confirmation dialog', () => {
	it('names exactly the containers that were selected, and nothing else', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('checkbox', { name: /shop-worker-1/ }));
		await fireEvent.click(screen.getByRole('checkbox', { name: /standalone-cache/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove containers…' }));

		const dialog = await screen.findByRole('dialog');
		expect(dialog.textContent).toContain('shop-worker-1');
		expect(dialog.textContent).toContain('standalone-cache');
		expect(dialog.textContent).not.toContain('shop-web-1');
		expect(calls('remove_container')).toHaveLength(0);
	});

	it('sends nothing when the dialog is cancelled', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('checkbox', { name: /shop-worker-1/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove containers…' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

		expect(calls('remove_container')).toHaveLength(0);
		// The selection itself survives a cancel — nothing about the request was acted on.
		expect(screen.getByText('1 container selected')).toBeTruthy();
	});
});

describe('the bulk-remove request itself', () => {
	it('fires every remove_container call before any of them resolves', async () => {
		const started: string[] = [];
		let resolveFirst!: (value: string) => void;
		const pending = new Promise<string>((resolve) => {
			resolveFirst = resolve;
		});

		respond({
			remove_container: (args?: { id: string }) => {
				started.push(args!.id);
				return args!.id === EXITED.id ? pending : Promise.resolve(`Removed ${args!.id}.`);
			},
			list_containers: () => Promise.resolve(LISTING)
		});
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('checkbox', { name: /shop-worker-1/ }));
		await fireEvent.click(screen.getByRole('checkbox', { name: /standalone-cache/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove containers…' }));
		const dialog = await screen.findByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

		await waitFor(() => expect(started).toEqual([EXITED.id, DEAD.id]));

		resolveFirst('Removed exited-1.');
		await waitFor(() => expect(screen.getByRole('status').textContent).toContain('2 containers'));
	});

	it('clears the selection and re-reads the list once removal succeeds', async () => {
		let listCalls = 0;
		respond({
			remove_container: 'Removed 1 container.',
			list_containers: () => {
				listCalls += 1;
				return Promise.resolve(
					listCalls === 1 ? LISTING : { stacks: [{ project: 'shop', containers: [RUNNING] }], unreadable: 0 }
				);
			}
		});
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('checkbox', { name: /shop-worker-1/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove containers…' }));
		const dialog = await screen.findByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

		// Phase 61D: an empty selection has no bar at all.
		await waitFor(() => expect(screen.queryByRole('region', { name: 'Selection' })).toBeNull());
		expect(calls('list_containers').length).toBeGreaterThan(1);
	});

	it('reports a partial failure as an error naming the first one, not as a quiet success', async () => {
		respond({
			remove_container: (args?: { id: string }) =>
				args!.id === EXITED.id
					? Promise.reject('container is still starting')
					: Promise.resolve(`Removed ${args!.id}.`)
		});
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('checkbox', { name: /shop-worker-1/ }));
		await fireEvent.click(screen.getByRole('checkbox', { name: /standalone-cache/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove containers…' }));
		const dialog = await screen.findByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('1 of 2');
		expect(alert.textContent).toContain('shop-worker-1');
		expect(screen.queryByRole('status')).toBeNull();
	});
});
