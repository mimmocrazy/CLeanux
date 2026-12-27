/**
 * Phase 75 — what the app does must not depend on the words it says it with.
 *
 * Found by the walk in Italian: Docker's "select every container that can be deleted" was asking
 * the *name* of a state, and once "exited" read "terminato" nothing could be deleted any more. The
 * box was off, the bar never came, and every test, all in English, was green.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const listing = {
	stacks: [
		{
			project: null,
			containers: ['running', 'exited', 'dead', 'created', 'paused'].map((state) => ({
				id: state,
				name: `box-${state}`,
				image: 'nginx:alpine',
				state,
				status: '',
				ports: [],
				project: null,
				service: null,
				created_epoch: 1_700_000_000
			}))
		}
	],
	unreadable: 0
};
const answers: Record<string, unknown> = {
	docker_status: { availability: 'ready', socket: '/var/run/docker.sock', api_version: '1.43', supported: true, message: null, fix_command: null },
	list_containers: listing,
	scan_docker_cleanup: { volumes: [], images: [], build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 }, sizes_unknown: 0 }
};
vi.mock('@tauri-apps/api/core', () => ({ invoke: (command: string) => Promise.resolve(answers[command]) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { locale } = await import('../../src/lib/i18n/index.svelte');
const { formatContainerState, isDeletableState } = await import('../../src/lib/format');
const DockerView = (await import('../../src/lib/DockerView.svelte')).default;

afterEach(() => locale.set('en'));

describe('decisions are taken on the state, not on its name', () => {
	it.each(['en', 'it'] as const)('knows what can be deleted in %s', (language) => {
		locale.set(language);
		const states = ['running', 'paused', 'restarting', 'exited', 'created', 'dead', 'removing'] as const;
		expect(states.filter(isDeletableState)).toEqual(['exited', 'created', 'dead']);
		expect(isDeletableState({ unknown: 'exited' })).toBe(false);
	});

	it('selects in Italian every container that can be deleted, and no other', async () => {
		locale.set('it');
		expect(formatContainerState('exited')).not.toBe('exited');
		render(DockerView);
		const all = await screen.findByRole('checkbox', { name: 'Seleziona tutti i container eliminabili' });
		expect(all).toBeEnabled();
		await fireEvent.click(all);
		const ticked = screen.getAllByRole<HTMLInputElement>('checkbox').filter((box) => box.checked && box !== all);
		expect(ticked.map((box) => box.getAttribute('aria-label'))).toEqual(['exited', 'dead', 'created'].map((state) => `Seleziona box-${state} per la rimozione`));
		expect(screen.getByRole('button', { name: 'Rimuovi container…' })).toBeInTheDocument();
	});
});
