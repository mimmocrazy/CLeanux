/**
 * Phase 18C — the Docker tab caches its findings but never its subscriptions.
 *
 * Everything else this phase caches is a *result*: a list of sockets, a report, a tree. Those
 * cost nothing to hold and describe a moment that has already passed. The Docker stats stream
 * is not a result — it is a live subscription, and caching one would leak it: the daemon would
 * go on reading cgroups once a second for a tab nobody is looking at, which is the exact cost
 * the unmount handler exists to stop.
 *
 * So the split pinned here is deliberate. The status, the container listing and the reclaimable
 * scan survive a tab switch and are not re-fetched. The stream is torn down on the way out and
 * reopened on the way in, and the sparkline histories go with it — they restart empty rather
 * than drawing a gap they cannot account for.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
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

const CONTAINER = {
	id: 'aaaaaaaaaaaabbbb',
	name: 'shop-web-1',
	image: 'nginx:alpine',
	state: 'running',
	status: 'Up 2 hours',
	ports: [],
	project: 'shop',
	service: 'web',
	created_epoch: 1_700_000_000
};

const LISTING = { stacks: [{ project: 'shop', containers: [CONTAINER] }], unreadable: 0 };

const RECLAIMABLE = {
	volumes: [],
	images: [],
	build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 },
	sizes_unknown: 0
};

function respond() {
	const answers: Record<string, unknown> = {
		docker_status: READY,
		list_containers: LISTING,
		scan_docker_cleanup: RECLAIMABLE
	};
	invoke.mockImplementation((command: string) => Promise.resolve(answers[command] ?? null));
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

describe('leaving the Docker tab', () => {
	it('stops both kinds of stream for every container', async () => {
		respond();

		const view = render(DockerView);
		await waitFor(() => expect(screen.getByText('shop-web-1')).toBeInTheDocument());

		view.unmount();

		await waitFor(() => expect(unlisten).toHaveBeenCalled());
		expect(invoke).toHaveBeenCalledWith('stop_container_stream', { kind: 'stats', id: null });
		expect(invoke).toHaveBeenCalledWith('stop_container_stream', { kind: 'logs', id: null });
	});
});

describe('returning to the Docker tab', () => {
	it('renders the containers it already listed without asking the daemon again', async () => {
		respond();

		const first = render(DockerView);
		await waitFor(() => expect(screen.getByText('shop-web-1')).toBeInTheDocument());
		expect(calls('docker_status')).toHaveLength(1);
		expect(calls('list_containers')).toHaveLength(1);

		first.unmount();
		render(DockerView);

		expect(await screen.findByText('shop-web-1')).toBeInTheDocument();
		expect(calls('docker_status')).toHaveLength(1);
		expect(calls('list_containers')).toHaveLength(1);
		expect(calls('scan_docker_cleanup')).toHaveLength(1);
	});

	it('reopens the stats stream, because the one it had was stopped on the way out', async () => {
		respond();

		const first = render(DockerView);
		await waitFor(() => expect(calls('follow_container_stats')).toHaveLength(1));

		first.unmount();
		render(DockerView);

		// A cached subscription is a leaked one, so there is nothing to reuse here: the second
		// visit opens its own, and only then can it draw a live figure honestly.
		await waitFor(() => expect(calls('follow_container_stats')).toHaveLength(2));
		expect(handlers.get('docker://stats')).toHaveLength(2);
	});
});
