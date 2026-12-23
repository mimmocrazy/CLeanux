/**
 * Phase 24E — the per-container Delete button.
 *
 * Gated the same way `crates/cleanux-docker`'s `ContainerState::is_deletable` gates the backend
 * call: `created`, `exited` and `dead` are the states a bare `docker rm` succeeds on, and every
 * other state — `running`, `restarting`, `paused` (still running, in different clothes) — leaves
 * the button disabled with the reason on it, never hidden. Phase 64 moved it into the row's menu.
 */
import { render, screen } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import ContainerRow from '../../src/lib/ContainerRow.svelte';
import { openMore } from '../support/rowMenu';
import type { Container, ContainerState } from '../../src/lib/types';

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

const noop = () => {};

async function mount(state: ContainerState, busy = false, onDelete: (c: Container) => void = noop) {
	render(ContainerRow, {
		props: {
			container: container({ state }),
			sample: null,
			busy,
			onStart: noop,
			onStop: noop,
			onRestart: noop,
			onLogs: noop,
			onEnv: noop,
			onDelete
		}
	});
	await openMore('shop-web-1');
}

function deleteButton(): HTMLButtonElement {
	return screen.getByRole('menuitem', { name: /^Delete…/ }) as HTMLButtonElement;
}

describe('the container Delete button', () => {
	it.each(['created', 'exited', 'dead'] as const)('is enabled when %s', async (state) => {
		await mount(state);
		expect(deleteButton().disabled).toBe(false);
	});

	it.each(['running', 'restarting', 'paused'] as const)('is disabled when %s', async (state) => {
		await mount(state);
		expect(deleteButton().disabled).toBe(true);
	});

	it('is disabled for a state this build has never heard of', async () => {
		await mount({ unknown: 'weird-state' });
		expect(deleteButton().disabled).toBe(true);
	});

	it('explains why it is disabled', async () => {
		await mount('running');
		expect(deleteButton().title).toContain('Stop the container');
		expect(deleteButton().textContent).toContain('stop it first');
	});

	it('carries no explanation once it is enabled', async () => {
		await mount('exited');
		expect(deleteButton().title).toBe('');
	});

	it('is disabled while an action for this container is in flight, even if deletable', async () => {
		await mount('exited', true);
		expect(deleteButton().disabled).toBe(true);
	});

	it('calls onDelete with the container when clicked', async () => {
		const onDelete = vi.fn();
		await mount('exited', false, onDelete);

		await fireEvent.click(deleteButton());

		expect(onDelete).toHaveBeenCalledOnce();
		expect(onDelete.mock.calls[0][0].id).toBe('aaaaaaaaaaaabbbb');
	});
});
