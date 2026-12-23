/**
 * Phase 51 — the Docker tab's mount no longer serializes independent round trips.
 *
 * Before this phase, mounting the tab awaited `list_containers` and then `scan_docker_cleanup`
 * one after another, and inside `followStats()` it opened each container's stats stream in a
 * sequential loop. Neither of those calls reads or writes anything the other touches, so the
 * ordering bought nothing but wall-clock time — and `scan_docker_cleanup` is documented as the
 * single slowest call in the app. (Phase 60 retired the `scan_exited_containers` call this test
 * originally also covered running concurrently — see `docs/phases/phase-60.md`.)
 *
 * These tests hold individual `invoke` calls open with controllable promises so they can prove
 * a negative: that a later call was already in flight *before* an earlier one resolved, which a
 * sequential `await` chain could never produce.
 */
import { render } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({
	listen: () => Promise.resolve(() => {})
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

function container(id: string) {
	return {
		id,
		name: `svc-${id}`,
		image: 'nginx:alpine',
		state: 'running',
		status: 'Up 2 hours',
		ports: [],
		project: 'shop',
		service: id,
		created_epoch: 1_700_000_000
	};
}

/** A promise this test can resolve on its own schedule, plus the resolver to do it with. */
function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

function calls(command: string) {
	return invoke.mock.calls.filter(([name]) => name === command);
}

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

describe('DockerView mount (Phase 51 concurrency)', () => {
	it('starts the listing and the cleanup scan together, not one after another', async () => {
		const listContainers = deferred<unknown>();
		const scanCleanup = deferred<unknown>();

		invoke.mockImplementation((command: string) => {
			switch (command) {
				case 'docker_status':
					return Promise.resolve(READY);
				case 'list_containers':
					return listContainers.promise;
				case 'scan_docker_cleanup':
					return scanCleanup.promise;
				default:
					return Promise.resolve(null);
			}
		});

		render(DockerView);

		// The proof of concurrency: the cleanup-scan call is issued while list_containers is
		// still unresolved. A sequential `await refresh(); await scanCleanup();` could not have
		// reached scan_docker_cleanup until list_containers settled.
		await vi.waitFor(() => expect(calls('scan_docker_cleanup')).toHaveLength(1));
		expect(calls('list_containers')).toHaveLength(1);

		listContainers.resolve({ stacks: [], unreadable: 0 });
		scanCleanup.resolve({
			volumes: [],
			images: [],
			build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 },
			sizes_unknown: 0
		});
		await vi.waitFor(() => expect(calls('list_containers')).toHaveLength(1));
	});

	it('opens every container stats stream without waiting for a prior one to resolve', async () => {
		const LISTING = {
			stacks: [{ project: 'shop', containers: [container('a'), container('b')] }],
			unreadable: 0
		};
		const statA = deferred<unknown>();
		const statB = deferred<unknown>();

		invoke.mockImplementation((command: string, args?: Record<string, unknown>) => {
			switch (command) {
				case 'docker_status':
					return Promise.resolve(READY);
				case 'list_containers':
					return Promise.resolve(LISTING);
				case 'scan_docker_cleanup':
					return Promise.resolve({
						volumes: [],
						images: [],
						build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 },
						sizes_unknown: 0
					});
				case 'stop_container_stream':
					return Promise.resolve(null);
				case 'follow_container_stats':
					return args?.id === 'a' ? statA.promise : statB.promise;
				default:
					return Promise.resolve(null);
			}
		});

		render(DockerView);

		// Both streams must be requested even though neither has answered yet — the old
		// sequential loop would only have reached the second call after the first settled.
		await vi.waitFor(() => expect(calls('follow_container_stats')).toHaveLength(2));

		statA.resolve(null);
		statB.resolve(null);
	});
});
