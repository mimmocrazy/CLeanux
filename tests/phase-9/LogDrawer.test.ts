/**
 * Phase 9 — the log drawer.
 *
 * Three promises are checked here:
 *
 * 1. Output from *this* container only. Every drawer listens to the same `docker://log` event,
 *    so a drawer that rendered whatever arrived would attribute one container's output to
 *    another — a wrong answer that looks exactly like a right one.
 * 2. A bounded buffer that admits it is bounded. Dropping old lines silently would present a
 *    window as if it were the whole log.
 * 3. The stream stops when the drawer closes. A stream nobody is reading is work the daemon
 *    keeps doing for nothing.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

const LogDrawer = (await import('../../src/lib/LogDrawer.svelte')).default;

function emit(name: string, payload: unknown) {
	for (const handler of handlers.get(name) ?? []) {
		handler({ payload });
	}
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

function mount() {
	return render(LogDrawer, { props: { container: CONTAINER, onClose: () => {} } });
}

beforeEach(() => {
	handlers.clear();
	invoke.mockReset();
	unlisten.mockReset();
	invoke.mockResolvedValue(undefined);
});

describe('the log drawer', () => {
	it('asks the backend to follow the container it was opened for', async () => {
		mount();

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('follow_container_logs', { id: CONTAINER.id })
		);
	});

	it('shows stdout and stderr in the order they arrived, marked but not separated', async () => {
		mount();
		await waitFor(() => expect(handlers.get('docker://log')).toBeTruthy());

		emit('docker://log', { id: CONTAINER.id, stream: 'stdout', text: 'listening on 80\n' });
		emit('docker://log', { id: CONTAINER.id, stream: 'stderr', text: 'upstream timed out\n' });

		const viewport = await screen.findByTestId('log-viewport');
		const lines = [...viewport.querySelectorAll('.line')];
		expect(lines.map((line) => line.textContent?.trim())).toEqual([
			'listening on 80',
			'upstream timed out',
		]);
		expect(lines[1].getAttribute('data-stream')).toBe('stderr');
	});

	it('ignores output belonging to another container', async () => {
		mount();
		await waitFor(() => expect(handlers.get('docker://log')).toBeTruthy());

		emit('docker://log', { id: 'somebody-else', stream: 'stdout', text: 'not mine\n' });

		const viewport = await screen.findByTestId('log-viewport');
		expect(viewport.textContent).not.toContain('not mine');
		expect(viewport.textContent).toContain('Waiting for output');
	});

	it('says how many lines it dropped rather than pretending to show the whole log', async () => {
		mount();
		await waitFor(() => expect(handlers.get('docker://log')).toBeTruthy());

		const text = Array.from({ length: 2100 }, (_, index) => `line ${index}`).join('\n') + '\n';
		emit('docker://log', { id: CONTAINER.id, stream: 'stdout', text });

		expect(await screen.findByText(/100 earlier lines are not shown/)).toBeTruthy();
	});

	it('says when the daemon ended the stream, with its reason', async () => {
		mount();
		await waitFor(() => expect(handlers.get('docker://stream-ended')).toBeTruthy());

		emit('docker://stream-ended', {
			id: CONTAINER.id,
			kind: 'logs',
			error: 'No such container: aaaaaaaaaaaa',
		});

		expect(await screen.findByText('No such container: aaaaaaaaaaaa')).toBeTruthy();
	});

	it('ignores the end of a stats stream for the same container', async () => {
		mount();
		await waitFor(() => expect(handlers.get('docker://stream-ended')).toBeTruthy());

		emit('docker://stream-ended', { id: CONTAINER.id, kind: 'stats', error: 'stats went away' });

		expect(screen.queryByText('stats went away')).toBeNull();
	});

	it('stops the stream when it is unmounted', async () => {
		const { unmount } = mount();
		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('follow_container_logs', { id: CONTAINER.id })
		);

		unmount();

		expect(invoke).toHaveBeenCalledWith('stop_container_stream', {
			kind: 'logs',
			id: CONTAINER.id,
		});
		expect(unlisten).toHaveBeenCalled();
	});

	it('reports a refusal to open the stream instead of waiting silently', async () => {
		invoke.mockImplementation((command: string) =>
			command === 'follow_container_logs'
				? Promise.reject('too many live streams are already open')
				: Promise.resolve(undefined)
		);
		mount();

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'too many live streams are already open'
		);
	});

	it('closes on Escape', async () => {
		const onClose = vi.fn();
		render(LogDrawer, { props: { container: CONTAINER, onClose } });

		await fireEvent.keyDown(window, { key: 'Escape' });

		expect(onClose).toHaveBeenCalledOnce();
	});
});
