/**
 * Phase 37 — starting and stopping `docker.service` from the Docker tab.
 *
 * What is being pinned here:
 *
 * - "Start Docker" appears only when the daemon is genuinely installed but not running — never
 *   for a machine that does not have Docker at all, where there is nothing to start.
 * - Starting sends no confirmation dialog of its own: the polkit prompt is the confirmation.
 * - "Stop Docker" appears once the tab is ready, and stopping goes through a confirm dialog —
 *   nothing is sent to the daemon until it is accepted.
 * - Cancelling the stop dialog sends nothing.
 * - Stopping releases the live streams, the same way leaving the tab does.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
	listen: () => Promise.resolve(() => {}),
}));

const DockerView = (await import('../../src/lib/DockerView.svelte')).default;

const READY = {
	availability: 'ready',
	socket: '/var/run/docker.sock',
	api_version: '1.43',
	supported: true,
	message: null,
	fix_command: null,
};

const NOT_RUNNING = {
	availability: 'not_running',
	socket: null,
	api_version: null,
	supported: true,
	message: 'Docker is installed but its daemon is not running.',
	fix_command: null,
};

const NOT_INSTALLED = {
	availability: 'not_installed',
	socket: null,
	api_version: null,
	supported: true,
	message: 'No Docker socket on this machine.',
	fix_command: null,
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
	created_epoch: 1_700_000_000,
};

const LISTING = { stacks: [{ project: 'shop', containers: [CONTAINER] }], unreadable: 0 };

const RECLAIMABLE = {
	volumes: [],
	images: [],
	build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 },
	sizes_unknown: 0,
};

function respond(overrides: Record<string, unknown> = {}) {
	const answers: Record<string, unknown> = {
		docker_status: READY,
		list_containers: LISTING,
		scan_docker_cleanup: RECLAIMABLE,
		...overrides,
	};
	invoke.mockImplementation((command: string) => {
		const answer = answers[command];
		if (answer instanceof Error) return Promise.reject(answer.message);
		if (typeof answer === 'function') return (answer as () => Promise<unknown>)();
		return Promise.resolve(answer);
	});
}

function calls(command: string) {
	return invoke.mock.calls.filter(([name]) => name === command);
}

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

describe('starting Docker', () => {
	it('offers Start Docker when the daemon is installed but not running', async () => {
		respond({ docker_status: NOT_RUNNING });
		render(DockerView);

		expect(await screen.findByText(/daemon is not running/)).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Start Docker' })).toBeTruthy();
	});

	it('offers no Start Docker button when Docker is not installed at all', async () => {
		respond({ docker_status: NOT_INSTALLED });
		render(DockerView);

		expect(await screen.findByText('No Docker socket on this machine.')).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Start Docker' })).toBeNull();
	});

	it('starts immediately, without a confirmation dialog of its own', async () => {
		respond({
			docker_status: NOT_RUNNING,
			set_docker_service_active: 'Started Docker',
		});
		render(DockerView);
		await screen.findByRole('button', { name: 'Start Docker' });

		await fireEvent.click(screen.getByRole('button', { name: 'Start Docker' }));

		expect(screen.queryByRole('dialog')).toBeNull();
		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('set_docker_service_active', { active: true })
		);
		// Two things carry role="status" while the daemon is still coming up — the "unavailable"
		// panel itself, and the success toast — so the toast is found by its own text instead.
		expect(await screen.findByText('Started Docker')).toBeTruthy();
	});

	it('re-reads status and the container list once the daemon is up', async () => {
		let statusCalls = 0;
		respond({
			docker_status: () => {
				statusCalls += 1;
				return Promise.resolve(statusCalls === 1 ? NOT_RUNNING : READY);
			},
			set_docker_service_active: 'Started Docker',
		});
		render(DockerView);
		await screen.findByRole('button', { name: 'Start Docker' });

		await fireEvent.click(screen.getByRole('button', { name: 'Start Docker' }));

		await waitFor(() => expect(calls('list_containers')).toHaveLength(1));
		expect(await screen.findByText('shop-web-1')).toBeTruthy();
	});

	it('reports a failed start as an error', async () => {
		respond({
			docker_status: NOT_RUNNING,
			set_docker_service_active: new Error('polkit authentication was cancelled'),
		});
		render(DockerView);
		await screen.findByRole('button', { name: 'Start Docker' });

		await fireEvent.click(screen.getByRole('button', { name: 'Start Docker' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('polkit authentication was cancelled');
	});
});

describe('stopping Docker', () => {
	it('offers Stop Docker once ready', async () => {
		respond();
		render(DockerView);

		expect(await screen.findByRole('button', { name: 'Stop Docker…' })).toBeTruthy();
	});

	it('sends nothing until the confirm dialog is accepted', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('button', { name: 'Stop Docker…' }));

		const dialog = await screen.findByRole('dialog');
		expect(dialog.textContent).toContain('1 container running now will stop');
		expect(calls('set_docker_service_active')).toHaveLength(0);
	});

	it('does nothing at all when the dialog is cancelled', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('button', { name: 'Stop Docker…' }));
		await screen.findByRole('dialog');
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(screen.queryByRole('dialog')).toBeNull();
		expect(calls('set_docker_service_active')).toHaveLength(0);
	});

	it('stops the daemon and releases the streams once confirmed', async () => {
		respond({
			set_docker_service_active: 'Stopped Docker',
			docker_status: () => Promise.resolve(READY),
		});
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('button', { name: 'Stop Docker…' }));
		const dialog = await screen.findByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Stop Docker' }));

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('set_docker_service_active', { active: false })
		);
		expect(invoke).toHaveBeenCalledWith('stop_container_stream', { kind: 'stats', id: null });
		expect(invoke).toHaveBeenCalledWith('stop_container_stream', { kind: 'logs', id: null });
	});

	it('reports a failed stop as an error', async () => {
		respond({
			set_docker_service_active: new Error('polkit authentication was cancelled'),
		});
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('button', { name: 'Stop Docker…' }));
		const dialog = await screen.findByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Stop Docker' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('polkit authentication was cancelled');
	});
});
