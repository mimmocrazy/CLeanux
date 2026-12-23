/**
 * Phase 64 — the Docker tab has one path for the eye.
 *
 * The containers, then the space they no longer need, each on its own sub-tab; one legend for every
 * stack; one badge per container; two verbs in the row and the rest behind one button.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DockerCleanupCard from '../../src/lib/DockerCleanupCard.svelte';
import RowMenu, { type RowMenuItem } from '../../src/lib/RowMenu.svelte';
import StackList from '../../src/lib/StackList.svelte';
import { containerSince } from '../../src/lib/format';
import { dockerTabCounts } from '../../src/lib/headerFigures';
import { DOCKER_SUBTABS } from '../../src/lib/sections';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { Container, ContainerListing, Reclaimable } from '../../src/lib/types';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const DockerView = (await import('../../src/lib/DockerView.svelte')).default;

const container = (name: string, overrides: Partial<Container> = {}): Container => ({
	id: `id-${name}`,
	name,
	image: 'nginx:alpine',
	state: 'running',
	status: 'Up 2 hours',
	ports: [],
	project: 'shop',
	service: name,
	created_epoch: 1_700_000_000,
	...overrides
});

const STACKS = [
	{ project: 'shop', containers: [container('web'), container('db', { state: 'exited', status: 'Exited (1) 2 days ago' })] },
	{ project: null, containers: [container('scratch', { state: 'exited', status: 'Exited (0) 5 weeks ago', project: null })] }
];
const LISTING = { stacks: STACKS, unreadable: 0 } as ContainerListing;
const RECLAIMABLE: Reclaimable = {
	volumes: [
		{ name: 'small', driver: 'local', mountpoint: '/v/small', size_bytes: 1000 },
		{ name: 'mystery', driver: 'local', mountpoint: '/v/mystery', size_bytes: null },
		{ name: 'large', driver: 'local', mountpoint: '/v/large', size_bytes: 9_000_000 }
	],
	images: [],
	build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 },
	sizes_unknown: 1
};

const noop = () => {};

describe('containerSince', () => {
	it.each([
		['Up 3 hours', '3 hours'],
		['Up 3 hours (healthy)', '3 hours, healthy'],
		['Up 3 hours (unhealthy)', '3 hours, unhealthy'],
		['Up 4 minutes (Paused)', '4 minutes'],
		['Exited (0) 2 days ago', '2 days ago'],
		['Created', '']
	])('%s reads "%s" beside the badge', (status, since) => {
		expect(containerSince(status)).toBe(since);
	});
});

describe('the two sub-tabs', () => {
	it('are the containers first, then the space', () => {
		expect(DOCKER_SUBTABS.map((tab) => tab.label)).toEqual(['Containers', 'Reclaimable space']);
	});

	it('count the containers, and claim no size before the scan', () => {
		expect(dockerTabCounts(LISTING, null).containers?.count).toBe('3');
		expect(dockerTabCounts(LISTING, null).space).toBeUndefined();
		expect(dockerTabCounts(null, null).containers).toBeUndefined();
	});
});

describe('StackList', () => {
	const mount = (extra = {}) =>
		render(StackList, {
			stacks: STACKS as never,
			samples: {},
			busy: null,
			stackBusy: undefined,
			onStart: noop,
			onStop: noop,
			onRestart: noop,
			onLogs: noop,
			onEnv: noop,
			onDelete: noop,
			onStackAction: noop,
			...extra
		});

	it('draws one legend over every stack, and one badge per container', () => {
		const { container: dom } = mount();

		expect(dom.querySelectorAll('.headers')).toHaveLength(1);
		expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['shop', 'Not part of a stack']);
		for (const row of screen.getAllByTestId('container-row')) {
			expect(row.querySelectorAll('.badge')).toHaveLength(1);
		}
		expect(dom.querySelector('[data-container="id-db"] .state')?.textContent).toMatch(/exit 1\s*2 days ago/);
	});

	it('keeps two verbs in the row, and every verb in its menu', async () => {
		mount();
		const row = screen.getAllByTestId('container-row')[0];
		expect(within(row).getAllByRole('button').map((button) => button.textContent?.trim() || button.getAttribute('aria-label'))).toEqual(['Logs', 'Stop', 'More for web']);

		await fireEvent.click(within(row).getByRole('button', { name: 'More for web' }));
		expect(screen.getAllByRole('menuitem').map((entry) => entry.textContent?.trim().split(/\s/)[0])).toEqual(['Logs', 'Environment', 'Stop', 'Restart', 'Delete…']);
	});

	it('puts the master checkbox in the legend', async () => {
		const toggle = vi.fn();
		mount({ master: { checked: false, indeterminate: false, disabled: false, toggle } });

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select all deletable containers' }));
		expect(toggle).toHaveBeenCalledOnce();
	});
});

describe('RowMenu', () => {
	const run = vi.fn();
	const items: RowMenuItem[] = [
		{ label: 'First', run },
		{ label: 'Second', run: noop },
		{ label: 'Third', run: noop, disabled: true, note: 'not now' }
	];
	const trigger = () => screen.getByRole('button', { name: 'More for web' });

	beforeEach(() => run.mockReset());

	it('opens on the first entry, moves with the arrows past what is disabled, and closes on Escape', async () => {
		render(RowMenu, { label: 'web', items });
		await fireEvent.click(trigger());
		const [first, second, third] = screen.getAllByRole('menuitem');
		await waitFor(() => expect(first).toHaveFocus());

		await fireEvent.keyDown(first, { key: 'ArrowDown' });
		expect(second).toHaveFocus();
		await fireEvent.keyDown(second, { key: 'ArrowDown' });
		expect(first).toHaveFocus();
		expect(third).toBeDisabled();
		expect(third.textContent).toContain('not now');

		await fireEvent.keyDown(first, { key: 'Escape' });
		expect(screen.queryByRole('menu')).toBeNull();
		expect(trigger()).toHaveFocus();
	});

	it('runs the entry once and closes', async () => {
		render(RowMenu, { label: 'web', items });
		await fireEvent.click(trigger());
		await fireEvent.click(screen.getByRole('menuitem', { name: 'First' }));

		expect(run).toHaveBeenCalledOnce();
		expect(screen.queryByRole('menu')).toBeNull();
	});

	it('closes on a press anywhere else, and does nothing', async () => {
		render(RowMenu, { label: 'web', items });
		await fireEvent.click(trigger());
		await fireEvent.pointerDown(document.body);

		expect(screen.queryByRole('menu')).toBeNull();
		expect(run).not.toHaveBeenCalled();
	});
});

describe('DockerView', () => {
	beforeEach(() => {
		resetScanStores();
		invoke.mockReset();
		invoke.mockImplementation((command: string) =>
			Promise.resolve(
				{
					docker_status: { availability: 'ready', socket: '/var/run/docker.sock', api_version: '1.47', supported: true, message: null, fix_command: null },
					list_containers: LISTING,
					scan_docker_cleanup: RECLAIMABLE
				}[command]
			)
		);
	});

	it('says it is asking Docker for as long as Docker has not answered', async () => {
		resetScanStores();
		invoke.mockImplementation(() => new Promise(() => {}));
		render(DockerView);

		expect(await screen.findByRole('progressbar', { name: 'Asking Docker' })).toBeInTheDocument();
	});

	it('puts the containers first and the service they run on after them', async () => {
		render(DockerView);
		const list = await screen.findByRole('region', { name: 'Containers' });
		const service = screen.getByRole('button', { name: 'Stop Docker…' });

		expect(list.compareDocumentPosition(service) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(screen.getByText('/var/run/docker.sock').tagName).toBe('CODE');
		expect(screen.queryByRole('region', { name: 'Reclaimable space' })).toBeNull();
	});

	it('lists the largest first and an unknown size last, and keeps a tick across the sub-tabs', async () => {
		const { rerender } = render(DockerView, { view: 'space' });
		const volumes = await screen.findByRole('region', { name: 'Volumes nothing is using' });
		expect(within(volumes).getAllByRole('listitem').map((row) => row.querySelector('.primary')?.textContent)).toEqual(['large', 'small', 'mystery']);

		await fireEvent.click(within(volumes).getByRole('checkbox', { name: /small/ }));
		await rerender({ view: 'containers' });
		expect(screen.queryByRole('region', { name: 'Reclaimable space' })).toBeNull();
		await rerender({ view: 'space' });
		expect(screen.getByRole('checkbox', { name: /small/ })).toBeChecked();
	});
});

describe('the reclaimable space', () => {
	const props = (reclaimable: Reclaimable | null, loading = false) => ({ reclaimable, loading, onScan: noop, onRequestRemove: noop, onRequestPrune: noop });
	const image = (id: string, shared_bytes: number) => ({ id: `sha256:${id}`, tags: [`${id}:latest`], size_bytes: 5_000_000_000, shared_bytes, exclusive_bytes: 5_000_000_000 - shared_bytes, dangling: false, created_epoch: 0 });

	it('shows that it is measuring, not an empty page with a dead button', () => {
		render(DockerCleanupCard, props(null, true));

		expect(screen.getByRole('progressbar', { name: 'Measuring what Docker holds' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Scan/ })).toBeNull();
	});

	it('leaves out figures that explain nothing', () => {
		render(DockerCleanupCard, props({ ...RECLAIMABLE, images: [image('alone', 2), image('layered', 2_000_000_000)] } as Reclaimable));

		expect(screen.getAllByText(/shared with other images/)).toHaveLength(1);
		expect(screen.queryByText(/2 B/)).toBeNull();
		expect(screen.queryByText(/still in use by an image stays/)).toBeNull();
	});
});
