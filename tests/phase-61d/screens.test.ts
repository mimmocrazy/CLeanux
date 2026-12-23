/**
 * Phase 61D — Docker and Ports in the 61C row grammar, from the outside.
 *
 * - Row verbs fade in on hover or focus, but they are hidden with opacity only: a keyboard or
 *   screen-reader user reaches them without hovering, so they stay in the accessibility tree.
 * - Docker's header Refresh re-reads both the containers and the cleanup figures, and reports
 *   busy while either read is in flight.
 * - The selection bar is absent until something is selected; there is no "remove" verb waiting
 *   for an empty selection.
 * - With the daemon off, the screen offers "Check again" and "Start Docker". Starting has no
 *   dialog of its own — the polkit prompt is the confirmation (phase-37). Stopping a running
 *   daemon is "Stop Docker…" and sends nothing until its dialog is accepted.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const DockerView = (await import('../../src/lib/DockerView.svelte')).default;

const READY = { availability: 'ready', socket: '/var/run/docker.sock', api_version: '1.47', supported: true, message: null, fix_command: null };
const RUNNING = {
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
const STOPPED = { ...RUNNING, id: 'ccccccccccccdddd', name: 'shop-old-1', state: 'exited', status: 'Exited (0)' };
const LISTING = { stacks: [{ project: 'shop', containers: [RUNNING, STOPPED] }], unreadable: 0 };
const RECLAIMABLE = { volumes: [], images: [], build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 }, sizes_unknown: 0 };

function respond(overrides: Record<string, unknown> = {}) {
	const answers: Record<string, unknown> = { docker_status: READY, list_containers: LISTING, scan_docker_cleanup: RECLAIMABLE, ...overrides };
	invoke.mockImplementation((command: string) => {
		const answer = answers[command];
		return typeof answer === 'function' ? (answer as () => unknown)() : Promise.resolve(answer ?? null);
	});
}

const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command).length;

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

it('reads both Docker reports after Check again detects a running daemon', async () => {
	respond({ docker_status: { ...READY, availability: 'not_running' } });
	render(DockerView);
	const check = await screen.findByRole('button', { name: 'Check again' });
	respond();
	await fireEvent.click(check);
	await screen.findByText('shop-web-1');
	expect(calls('scan_docker_cleanup')).toBe(1);
	expect(calls('list_containers')).toBe(1);
});

it('never reopens Docker streams when the tab closes during a listing', async () => {
	let complete!: (value: typeof LISTING) => void;
	respond({ list_containers: new Promise<typeof LISTING>((resolve) => { complete = resolve; }) });
	const view = render(DockerView);
	await waitFor(() => expect(calls('list_containers')).toBe(1));
	view.unmount();
	complete(LISTING);
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(calls('follow_container_stats')).toBe(0);
	expect(calls('stop_container_stream')).toBe(2);
});

describe('row verbs stay reachable', () => {
	it.each(['src/lib/ContainerRow.svelte', 'src/lib/SocketList.svelte'])('%s keeps them in sight, muted until the row is reached', (file) => {
		const css = readFileSync(join(process.cwd(), file), 'utf8');
		const rule = css.match(/\n\t\.row-verbs \{([^}]*)\}/)?.[1] ?? '';
		expect(rule).not.toMatch(/opacity:\s*0|display:\s*none|visibility:\s*hidden/);
		expect(css).toMatch(/\n\t\.row-verbs \.btn \{[^}]*color:\s*var\(--color-ink-muted\)/);
		expect(css).toMatch(/\.row:focus-within \.row-verbs \.btn\s*\{[^}]*color:\s*var\(--color-ink\)/);
	});

	it('a container row exposes its verbs by role without hovering', async () => {
		respond();
		render(DockerView);
		const row = (await screen.findByText('shop-web-1')).closest('.row') as HTMLElement;
		expect(within(row).getByRole('button', { name: /logs/i })).toBeInTheDocument();
		expect(within(row).getByRole('button', { name: /stop/i })).toBeInTheDocument();
	});
});

describe("Docker's header Refresh", () => {
	it('re-reads containers and cleanup together', async () => {
		respond();
		const { component } = render(DockerView);
		await screen.findByText('shop-web-1');
		await waitFor(() => expect(component.refreshing()).toBe(false));
		const before = [calls('list_containers'), calls('scan_docker_cleanup')];
		await component.rescan();
		expect(calls('list_containers')).toBe(before[0] + 1);
		expect(calls('scan_docker_cleanup')).toBe(before[1] + 1);
	});

	it('is busy while a read is in flight, and ignores a second press', async () => {
		respond();
		const { component } = render(DockerView);
		await screen.findByText('shop-web-1');
		await waitFor(() => expect(component.refreshing()).toBe(false));
		let release: (value: unknown) => void = () => {};
		respond({ list_containers: () => new Promise((resolve) => (release = resolve)) });
		const first = component.rescan();
		await waitFor(() => expect(component.refreshing()).toBe(true));
		const count = calls('list_containers');
		expect(component.rescan()).toBeUndefined();
		expect(calls('list_containers')).toBe(count);
		release(LISTING);
		await first;
		await waitFor(() => expect(component.refreshing()).toBe(false));
	});
});

describe('selection', () => {
	it('shows no selection bar and no remove verb until a container is chosen', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop-web-1');
		expect(screen.queryByRole('region', { name: 'Selection' })).toBeNull();
		expect(screen.queryByRole('button', { name: /remove containers/i })).toBeNull();
		await fireEvent.click(screen.getByRole('checkbox', { name: /select shop-old-1/i }));
		const bar = await screen.findByRole('region', { name: 'Selection' });
		expect(within(bar).getByText(/1 container selected/)).toBeInTheDocument();
		expect(within(bar).getByRole('button', { name: /remove containers/i })).toBeInTheDocument();
	});
});

describe('the daemon', () => {
	it('when off, offers Check again and Start Docker', async () => {
		respond({
			docker_status: { availability: 'not_running', socket: '/var/run/docker.sock', api_version: null, supported: true, message: 'The Docker daemon is not running.', fix_command: null },
		});
		render(DockerView);
		expect(await screen.findByRole('button', { name: 'Check again' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Start Docker' })).toBeInTheDocument();
	});

	it('when running, stopping it asks first and sends nothing until accepted', async () => {
		respond();
		render(DockerView);
		await screen.findByText('shop-web-1');
		await fireEvent.click(screen.getByRole('button', { name: 'Stop Docker…' }));
		expect(await screen.findByRole('dialog')).toBeInTheDocument();
		expect(calls('set_docker_service_active')).toBe(0);
	});
});
