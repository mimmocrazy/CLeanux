/**
 * Phase 9 — the Docker tab, from the outside.
 *
 * What is being pinned here is the honesty of the tab as a whole:
 *
 * - The `docker` group is root-equivalent, and the tab says so instead of offering a button
 *   that would grant it. The command is text to copy; nothing runs it.
 * - A live sample reaches the row it belongs to, and only that row.
 * - Deletion is preceded by a preview naming exactly what will go, with the figure that will
 *   actually be freed — and the request that follows carries exactly those names.
 * - The build cache is the one thing that cannot be previewed, and the dialog admits it rather
 *   than implying a list it does not have.
 * - A failure is an error, not a status line. That distinction is the Phase 7 bug this suite
 *   keeps out.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Module-level stores outlive the components that read them, which is the point — and the
// reason a test must start from a known-empty one rather than inheriting the previous test's.
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { openMore, pressMore } from '../support/rowMenu';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args),
}));

type Handler = (event: { payload: unknown }) => void;
const handlers = new Map<string, Handler[]>();
const unlisten = vi.fn();

vi.mock('@tauri-apps/api/event', () => ({
	listen: (name: string, handler: Handler) => {
		handlers.set(name, [...(handlers.get(name) ?? []), handler]);
		return Promise.resolve(unlisten);
	},
}));

const DockerView = (await import('../../src/lib/DockerView.svelte')).default;

function emit(name: string, payload: unknown) {
	for (const handler of handlers.get(name) ?? []) {
		handler({ payload });
	}
}

const READY = {
	availability: 'ready',
	socket: '/var/run/docker.sock',
	api_version: '1.43',
	supported: true,
	message: null,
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
	volumes: [
		{
			name: 'orphan_cache',
			driver: 'local',
			mountpoint: '/var/lib/docker/volumes/orphan_cache/_data',
			size_bytes: 1_073_741_824,
		},
		{
			name: 'unknown_size',
			driver: 'local',
			mountpoint: '/var/lib/docker/volumes/unknown_size/_data',
			size_bytes: null,
		},
	],
	images: [
		{
			id: 'sha256:bbbb',
			tags: [],
			size_bytes: 300_000_000,
			shared_bytes: 100_000_000,
			exclusive_bytes: 200_000_000,
			dangling: true,
			created_epoch: 1,
		},
	],
	build_cache: { entries: [], reclaimable_bytes: 2_000_000_000, in_use_bytes: 500_000_000 },
	sizes_unknown: 1,
};

/** Answers each command by name, so a test only states the ones it cares about. */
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
	handlers.clear();
	invoke.mockReset();
	unlisten.mockReset();
	resetScanStores();
});

describe('the Docker tab', () => {
	it('explains what the docker group is, and does not offer to join it for you', async () => {
		respond({
			docker_status: {
				availability: 'permission_denied',
				socket: '/var/run/docker.sock',
				api_version: null,
				supported: true,
				message:
					'Your user cannot open the Docker socket. Adding yourself to the `docker` group grants access — note that this is equivalent to root on this machine.',
				fix_command: 'sudo usermod -aG docker $USER',
			},
		});
		render(DockerView);

		expect(await screen.findByText(/equivalent to root on this machine/)).toBeTruthy();
		expect(screen.getByText('sudo usermod -aG docker $USER').tagName).toBe('PRE');
		// No button anywhere runs it: every command invoked so far is a read.
		expect(calls('start_container')).toHaveLength(0);
		expect(invoke.mock.calls.every(([name]) => name !== 'grant_docker_access')).toBe(true);
	});

	it('treats a machine without Docker as an ordinary state, not a failure', async () => {
		respond({
			docker_status: {
				availability: 'not_installed',
				socket: null,
				api_version: null,
				supported: true,
				message: 'No Docker socket on this machine.',
				fix_command: null,
			},
		});
		render(DockerView);

		expect(await screen.findByText('No Docker socket on this machine.')).toBeTruthy();
		expect(screen.queryByRole('alert')).toBeNull();
		expect(calls('list_containers')).toHaveLength(0);
	});

	it('follows the running containers it listed, and stops them all first', async () => {
		respond();
		render(DockerView);

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('follow_container_stats', { id: CONTAINER.id })
		);
		expect(invoke).toHaveBeenCalledWith('stop_container_stream', { kind: 'stats', id: null });
	});

	it('routes a live sample to the container it belongs to', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop-web-1');

		emit('docker://stats', {
			id: CONTAINER.id,
			cpu_percent: 4.2,
			cpu_unmeasured: null,
			memory_bytes: 400_000_000,
			memory_limit_bytes: 2_000_000_000,
			memory_limit_is_host: false,
			memory_percent: 20,
			online_cpus: 8,
		});

		await waitFor(() => expect(screen.getByText(/4\.2%/)).toBeTruthy());
	});

	it('stops every stream when the tab goes away', async () => {
		respond();
		const { unmount } = render(DockerView);
		await screen.findByText('shop-web-1');

		unmount();

		expect(invoke).toHaveBeenCalledWith('stop_container_stream', { kind: 'stats', id: null });
		expect(invoke).toHaveBeenCalledWith('stop_container_stream', { kind: 'logs', id: null });
	});

	it('reports a lifecycle failure as an error, not as a success line', async () => {
		respond({ stop_container: new Error('container is already stopping') });
		render(DockerView);
		await screen.findByText('shop-web-1');

		await fireEvent.click(screen.getByRole('button', { name: 'Stop' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('container is already stopping');
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('writes the outcome after the refresh, so it survives it', async () => {
		respond({ restart_container: 'Container aaaaaaaaaaaa restarted.' });
		render(DockerView);
		await screen.findByText('shop-web-1');

		await pressMore('shop-web-1', 'Restart');

		const status = await screen.findByRole('status');
		expect(status.textContent).toContain('restarted');
		expect(calls('list_containers').length).toBeGreaterThan(1);
	});

	it('counts containers it could not read rather than showing a quietly shorter list', async () => {
		respond({ list_containers: { ...LISTING, unreadable: 2 } });
		render(DockerView);

		expect(await screen.findByText(/2 containers could not be read/)).toBeTruthy();
	});

	it('measures an image by what deleting it frees, not by what it occupies', async () => {
		respond();
		render(DockerView, { view: 'space' });
		await screen.findByRole('checkbox', { name: /orphan_cache/ });

		// 300 MB on disk, 100 MB shared: 200 MB is what actually comes back.
		// In its row, and in the total of a group that holds only it.
		expect(await screen.findAllByText('191 MB')).toHaveLength(2);
		expect(screen.queryByText('286 MB')).toBeNull();
	});

	it('shows an unknown volume size as unknown, and counts it apart from the total', async () => {
		respond();
		render(DockerView, { view: 'space' });
		await screen.findByRole('checkbox', { name: /orphan_cache/ });

		expect(await screen.findByText('unknown_size')).toBeTruthy();
		expect(screen.getByText(/1 item has no size/)).toBeTruthy();
	});

	it('removes exactly what the dialog listed, by name', async () => {
		respond({ remove_docker_items: 'Removed 1 item(s), freeing 1073741824 bytes.' });
		render(DockerView, { view: 'space' });
		await screen.findByRole('checkbox', { name: /orphan_cache/ });

		await fireEvent.click(await screen.findByRole('checkbox', { name: /orphan_cache/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove selected…' }));

		// The preview names the volume in full and warns what a volume is.
		const dialog = await screen.findByRole('dialog');
		expect(dialog.textContent).toContain('orphan_cache');
		expect(dialog.textContent).toContain('holds data');

		await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('remove_docker_items', {
				volumes: ['orphan_cache'],
				images: [],
			})
		);
	});

	it('does not send a removal the user cancelled', async () => {
		respond();
		render(DockerView, { view: 'space' });
		await screen.findByRole('checkbox', { name: /orphan_cache/ });

		await fireEvent.click(await screen.findByRole('checkbox', { name: /orphan_cache/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove selected…' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

		expect(calls('remove_docker_items')).toHaveLength(0);
	});

	it('admits that the build cache cannot be previewed', async () => {
		respond({ prune_docker_build_cache: 'Build cache pruned, freeing 2000000000 bytes.' });
		render(DockerView, { view: 'space' });
		await screen.findByRole('checkbox', { name: /orphan_cache/ });

		await fireEvent.click(await screen.findByRole('button', { name: 'Prune build cache…' }));

		const dialog = await screen.findByRole('dialog');
		expect(dialog.textContent).toContain('cannot be previewed');
		expect(dialog.textContent).toContain('no per-record delete');

		await fireEvent.click(screen.getByRole('button', { name: 'Prune' }));

		await waitFor(() => expect(calls('prune_docker_build_cache')).toHaveLength(1));
	});

	it('re-scans after a removal, so the figures on screen match the daemon', async () => {
		respond({ remove_docker_items: 'Removed 1 item(s), freeing 1073741824 bytes.' });
		render(DockerView, { view: 'space' });
		await screen.findByRole('checkbox', { name: /orphan_cache/ });

		await fireEvent.click(await screen.findByRole('checkbox', { name: /orphan_cache/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove selected…' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));

		// One scan on mount, one after the removal (Phase 61D: no manual scan in between any more).
		await waitFor(() => expect(calls('scan_docker_cleanup').length).toBe(2));
	});

	it('reports a refused removal as an error rather than a quiet success', async () => {
		respond({
			remove_docker_items: new Error(
				'the scan these items came from is gone — scan again so the sizes on screen are the ones being deleted'
			),
		});
		render(DockerView, { view: 'space' });
		await screen.findByRole('checkbox', { name: /orphan_cache/ });

		await fireEvent.click(await screen.findByRole('checkbox', { name: /orphan_cache/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove selected…' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('scan again');
	});
});

describe('the stack-wide controls, end to end', () => {
	const MEMBERS = {
		project: 'shop',
		names: ['shop-web-1', 'shop-db-1'],
		affected: 2,
	};

	it('previews before acting, and acts on nothing until the dialog is accepted', async () => {
		respond({ preview_stack_action: MEMBERS });
		render(DockerView);
		await screen.findByText('shop');

		await openMore('shop');
		await fireEvent.click(screen.getByTestId('stack-stop'));

		// The preview arrived; the action has not been sent.
		expect(await screen.findByTestId('stack-action-dialog')).toBeTruthy();
		expect(calls('stack_action')).toHaveLength(0);
		expect(calls('preview_stack_action')[0][1]).toEqual({
			project: 'shop',
			action: 'stop',
		});
	});

	it('re-reads the membership at preview time rather than trusting the list on screen', async () => {
		// A `docker compose up` between the last refresh and this click adds a service. The dialog
		// lists what the daemon says now, not what the row cache remembers.
		respond({
			preview_stack_action: {
				...MEMBERS,
				names: [...MEMBERS.names, 'shop-cache-1'],
				affected: 3,
			},
		});
		render(DockerView);
		await screen.findByText('shop');

		await openMore('shop');
		await fireEvent.click(screen.getByTestId('stack-stop'));

		expect(await screen.findByText('shop-cache-1')).toBeTruthy();
	});

	it('sends the action once the dialog is confirmed, then refreshes', async () => {
		respond({
			preview_stack_action: MEMBERS,
			stack_action: 'Stack shop: 2 container(s) stopped.',
		});
		render(DockerView);
		await screen.findByText('shop');
		await openMore('shop');
		await fireEvent.click(screen.getByTestId('stack-stop'));

		await fireEvent.click(await screen.findByRole('button', { name: 'Stop 2' }));

		await waitFor(() => expect(calls('stack_action')).toHaveLength(1));
		expect(calls('stack_action')[0][1]).toEqual({
			project: 'shop',
			action: 'stop',
		});
		const status = await screen.findByRole('status');
		expect(status.textContent).toContain('2 container(s) stopped');
		// The list is re-read afterwards, so the states on screen are the ones the daemon has.
		await waitFor(() => expect(calls('list_containers').length).toBeGreaterThan(1));
	});

	it('keeps the stack and its rows locked through the refresh, not just the request', async () => {
		// The daemon has already answered `stack_action` here — the point being tested is that
		// the buttons stay disabled while the *following* `list_containers` is still pending, so
		// nothing can be clicked against rows that still show the pre-action state.
		let listCalls = 0;
		let releaseSecondListing: () => void = () => {};
		const secondListing = new Promise((resolve) => {
			releaseSecondListing = () => resolve(LISTING);
		});

		respond({
			preview_stack_action: MEMBERS,
			stack_action: 'Stack shop: 2 container(s) stopped.',
			list_containers: () => {
				listCalls += 1;
				return listCalls === 1 ? Promise.resolve(LISTING) : secondListing;
			},
		});
		render(DockerView);
		await screen.findByText('shop');
		await openMore('shop');
		await fireEvent.click(screen.getByTestId('stack-stop'));
		await fireEvent.click(await screen.findByRole('button', { name: 'Stop 2' }));

		await waitFor(() => expect(calls('stack_action')).toHaveLength(1));
		await openMore('shop');
		expect(screen.getByTestId('stack-stop')).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Stop' })).toBeDisabled();

		releaseSecondListing();

		await waitFor(() => expect(screen.getByTestId('stack-stop')).not.toBeDisabled());
		expect(screen.getByRole('button', { name: 'Stop' })).not.toBeDisabled();
	});

	it('reports a partly failed stack action as an error, carrying what did work', async () => {
		respond({
			preview_stack_action: MEMBERS,
			stack_action: new Error(
				'Stack shop: 1 container(s) stopped. 1 failed: shop-db-1: the daemon refused (HTTP 409)',
			),
		});
		render(DockerView);
		await screen.findByText('shop');
		await openMore('shop');
		await fireEvent.click(screen.getByTestId('stack-stop'));

		await fireEvent.click(await screen.findByRole('button', { name: 'Stop 2' }));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('1 failed');
		expect(alert.textContent).toContain('shop-db-1');
		// Not a status line. A green notice over a half-stopped stack is false reassurance.
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('does nothing at all when the dialog is cancelled', async () => {
		respond({ preview_stack_action: MEMBERS });
		render(DockerView);
		await screen.findByText('shop');
		await openMore('shop');
		await fireEvent.click(screen.getByTestId('stack-stop'));
		await screen.findByTestId('stack-action-dialog');

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(calls('stack_action')).toHaveLength(0);
		expect(screen.queryByTestId('stack-action-dialog')).toBeNull();
	});

	it('surfaces a failed preview instead of opening a dialog it cannot fill', async () => {
		respond({
			preview_stack_action: new Error(
				'no containers are in the stack "shop" any more — refresh to see what is actually running',
			),
		});
		render(DockerView);
		await screen.findByText('shop');

		await openMore('shop');
		await fireEvent.click(screen.getByTestId('stack-stop'));

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('any more');
		expect(screen.queryByTestId('stack-action-dialog')).toBeNull();
	});
});

describe('the environment panel, end to end', () => {
	it('is not read until it is asked for', async () => {
		// Every container's environment on every refresh would be one inspection per row, and
		// would put every unmasked value in the webview for a panel nobody opened.
		respond();
		render(DockerView);
		await screen.findByText('shop');

		expect(calls('container_environment')).toHaveLength(0);
	});

	it('opens for the container whose button was pressed', async () => {
		respond({
			container_environment: {
				variables: [
					{
						key: 'POSTGRES_PASSWORD',
						value: null,
						masked: true,
						value_length: 7,
					},
				],
				masked: 1,
				guessed: true,
			},
		});
		render(DockerView);
		await screen.findByText('shop');

		await pressMore('shop-web-1', 'Environment');

		expect(await screen.findByTestId('env-panel')).toBeTruthy();
		expect(calls('container_environment')[0][1]).toEqual({ id: CONTAINER.id });
	});
});

describe('the CPU/memory alarm colour, end to end (Phase 24H, replacing the sparklines)', () => {
	function statsFrame(overrides: Record<string, unknown> = {}) {
		return {
			id: CONTAINER.id,
			cpu_percent: 12.5,
			cpu_unmeasured: null,
			memory_bytes: 400_000_000,
			memory_limit_bytes: 2_000_000_000,
			memory_limit_is_host: false,
			memory_percent: 20,
			online_cpus: 8,
			...overrides,
		};
	}

	it('renders no trend chart for a live sample any more', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop');

		emit('docker://stats', statsFrame());

		await waitFor(() => {
			expect(document.querySelector('[data-testid="cpu-trend"]')).toBeNull();
			expect(document.querySelector('[data-testid="memory-trend"]')).toBeNull();
			expect(document.querySelector('[data-testid="sparkline"]')).toBeNull();
		});
	});

	it('turns the CPU figure critical past 85%, live off a streamed frame', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop');

		emit('docker://stats', statsFrame({ cpu_percent: 92 }));

		await waitFor(() => {
			const cpu = document.querySelector(
				`[data-container="${CONTAINER.id}"] .cpu`,
			) as HTMLElement;
			expect(cpu.style.color).toBe('var(--load-critical)');
		});
	});

	it('drops the alarm on a refresh, along with the rest of the sample', async () => {
		respond();
		const { component } = render(DockerView);
		await screen.findByText('shop');
		emit('docker://stats', statsFrame({ cpu_percent: 92 }));
		await waitFor(() => {
			const cpu = document.querySelector(
				`[data-container="${CONTAINER.id}"] .cpu`,
			) as HTMLElement;
			expect(cpu.style.color).toBe('var(--load-critical)');
		});

		// Phase 61D: the page header's Refresh, which reaches the view through `rescan()`.
		await component.rescan();

		await waitFor(() => {
			const cpu = document.querySelector(
				`[data-container="${CONTAINER.id}"] .cpu`,
			) as HTMLElement;
			expect(cpu.style.color).toBe('');
		});
	});
});
