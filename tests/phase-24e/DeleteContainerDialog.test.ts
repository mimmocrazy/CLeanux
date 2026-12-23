/**
 * Phase 24E — the confirmation before a single container is removed.
 *
 * There is no force option here, unlike `TerminateDialog`'s process-domain equivalent: deleting
 * is gated on the container already being stopped (`ContainerRow`'s Delete button is disabled
 * otherwise), so there is nothing left to interrupt — only the question of what disappears with
 * the container.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import DeleteContainerDialog from '../../src/lib/DeleteContainerDialog.svelte';
import type { Container } from '../../src/lib/types';

function container(overrides: Partial<Container> = {}): Container {
	return {
		id: 'aaaaaaaaaaaabbbb',
		name: 'shop-web-1',
		image: 'myapp:latest',
		state: 'exited',
		status: 'Exited (0) 3 days ago',
		ports: [],
		project: 'shop',
		service: 'web',
		created_epoch: 1_700_000_000,
		...overrides
	};
}

function mount(
	overrides: Partial<Container> = {},
	handlers: Partial<{ onCancel: () => void; onConfirm: () => void }> = {}
) {
	return render(DeleteContainerDialog, {
		props: {
			container: container(overrides),
			onCancel: handlers.onCancel ?? (() => {}),
			onConfirm: handlers.onConfirm ?? (() => {})
		}
	});
}

describe('the container delete confirmation', () => {
	it('names the container in the title', () => {
		mount({ name: 'shop-web-1' });

		expect(screen.getByText('Delete shop-web-1?')).toBeTruthy();
	});

	it('names its image', () => {
		mount({ image: 'myapp:latest' });

		expect(screen.getByText(/myapp:latest/)).toBeTruthy();
	});

	it('says the writable layer is deleted but a volume is not', () => {
		mount();

		expect(screen.getByText(/writable layer/)).toBeTruthy();
		expect(screen.getByText(/volume this container wrote to is not touched/)).toBeTruthy();
	});

	it('mentions freed ports only when it published one', () => {
		mount({ ports: [{ container_port: 80, host_port: 8080, host_ip: null, protocol: 'tcp' }] });

		expect(screen.getByText(/port it published frees up/)).toBeTruthy();
	});

	it('says nothing about ports when none were published', () => {
		mount({ ports: [] });

		expect(screen.queryByText(/frees up/)).toBeNull();
	});

	it('cancels on Escape without deleting', async () => {
		const onCancel = vi.fn();
		const onConfirm = vi.fn();
		mount({}, { onCancel, onConfirm });

		await fireEvent.keyDown(window, { key: 'Escape' });

		expect(onCancel).toHaveBeenCalledOnce();
		expect(onConfirm).not.toHaveBeenCalled();
	});

	it('cancels on a backdrop click', async () => {
		const onCancel = vi.fn();
		mount({}, { onCancel });

		await fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);

		expect(onCancel).toHaveBeenCalledOnce();
	});

	it('deletes only when the confirmation is pressed', async () => {
		const onConfirm = vi.fn();
		mount({}, { onConfirm });

		expect(onConfirm).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
		expect(onConfirm).toHaveBeenCalledOnce();
	});
});
