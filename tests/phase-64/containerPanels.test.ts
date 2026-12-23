/**
 * Phase 64 — what a container row opens: its environment and its log.
 *
 * The environment used to open under the last stack, off the bottom of the window whenever the
 * list was long, so its button looked dead. Both are dialogs over the page now, and both have to
 * survive the moment between being dismissed and having finished closing.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));

import EnvPanel from '../../src/lib/EnvPanel.svelte';
import LogDrawer from '../../src/lib/LogDrawer.svelte';
import type { Container } from '../../src/lib/types';

const container: Container = {
	id: 'a1', name: 'shop-web-1', image: 'nginx', state: 'running', status: 'Up', ports: [], project: null, service: null, created_epoch: 0,
};

beforeEach(() => {
	invoke.mockReset();
	invoke.mockImplementation(async (command: string) =>
		command === 'container_environment' ? { variables: [{ key: 'TZ', value: 'UTC', masked: false, value_length: null }], masked: 0, guessed: false } : null
	);
});

describe('the environment', () => {
	it('opens over the page, wherever its row is, with the focus on Close', async () => {
		const { container: host } = render(EnvPanel, { container, onClose: () => {} });
		const dialog = screen.getByRole('dialog', { name: 'Environment of shop-web-1' });
		expect(host.contains(dialog)).toBe(false);
		await waitFor(() => expect(document.activeElement?.textContent).toBe('Close'));
		expect(await screen.findByText('1 variable')).toBeTruthy();
	});

	it('closes on Escape', async () => {
		const onClose = vi.fn();
		render(EnvPanel, { container, onClose });
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(onClose).toHaveBeenCalledOnce();
	});
});

describe('the log', () => {
	it('takes the focus, so Escape and Tab act on it and not on the row behind', async () => {
		render(LogDrawer, { container, onClose: () => {} });
		await waitFor(() => expect(document.activeElement?.textContent).toBe('Close'));
	});

	it('stops the stream it started even when its container has already been cleared', async () => {
		const { rerender, unmount } = render(LogDrawer, { container, onClose: () => {} });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('follow_container_logs', { id: 'a1' }));
		await rerender({ container: { ...container, id: 'other' } });
		unmount();
		expect(invoke).toHaveBeenCalledWith('stop_container_stream', { kind: 'logs', id: 'a1' });
	});
});
