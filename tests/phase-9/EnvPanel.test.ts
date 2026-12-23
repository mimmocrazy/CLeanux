/**
 * Phase 9 — the environment panel, and the secret that is not in it.
 *
 * The claim this suite exists to keep is narrow and absolute: **a masked value never reaches the
 * browser.** It is not hidden behind CSS, not held in a variable and rendered on a flag, not sent
 * and re-masked. So the tests do not only look at what is on screen — they assert on the
 * *serialised DOM* and on the arguments of the calls, because "not visible" and "not present" are
 * different facts and only the second one survives a screenshot or a devtools panel.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args),
}));

const EnvPanel = (await import('../../src/lib/EnvPanel.svelte')).default;
import type { Container, EnvironmentReport } from '../../src/lib/types';

const container: Container = {
	id: 'aaaaaaaaaaaabbbb',
	name: 'shop-db-1',
	image: 'postgres:16',
	state: 'running',
	status: 'Up 2 hours',
	ports: [],
	project: 'shop',
	service: 'db',
	created_epoch: 1_700_000_000,
};

const report: EnvironmentReport = {
	variables: [
		{ key: 'POSTGRES_USER', value: 'shop', masked: false, value_length: null },
		{ key: 'POSTGRES_PASSWORD', value: null, masked: true, value_length: 7 },
		{ key: 'EMPTY_SECRET', value: null, masked: true, value_length: 0 },
	],
	masked: 2,
	guessed: true,
};

function mount(answer: EnvironmentReport = report) {
	invoke.mockImplementation((command: string) => {
		if (command === 'container_environment') return Promise.resolve(answer);
		return Promise.reject(new Error(`unexpected command ${command}`));
	});
	return render(EnvPanel, { props: { container, onClose: () => {} } });
}

/** The row for one variable, once the panel has finished reading. */
async function rowFor(key: string): Promise<HTMLElement> {
	await screen.findByText(key);
	return document.querySelector(`[data-key="${key}"]`) as HTMLElement;
}

beforeEach(() => {
	invoke.mockReset();
});

describe('the environment panel', () => {
	it('shows an ordinary value in full', async () => {
		mount();

		await screen.findByText('POSTGRES_USER');
		expect(screen.getByText('shop')).toBeTruthy();
	});

	it('does not have the masked value anywhere in the document', async () => {
		mount();
		await screen.findByText('POSTGRES_PASSWORD');

		// The backend sent no value to hide, so there is nothing here to find — not in text, not
		// in an attribute, not in a title.
		expect(document.body.innerHTML).not.toContain('hunter2');
		expect(screen.queryByTestId('revealed-value')).toBeNull();
	});

	it('says how long the hidden value is, and nothing else about it', async () => {
		mount();

		const row = await rowFor('POSTGRES_PASSWORD');
		expect(row.textContent).toContain('hidden, 7 characters');
	});

	it('counts the hidden values so a partial list is never quietly partial', async () => {
		mount();

		expect(await screen.findByText('3 variables · 2 hidden')).toBeTruthy();
	});

	it('states that the masking is a guess about the name', async () => {
		// Without this line the panel would imply a guarantee it cannot make: a secret stored
		// under an unusual name is printed in full right beside the hidden ones.
		mount();

		const caution = await screen.findByText(/guessed from the variable/);
		expect(caution.textContent).toContain('not as a guarantee');
	});

	it('fetches a single value when one is revealed, naming only that key', async () => {
		mount();
		await screen.findByText('POSTGRES_PASSWORD');

		invoke.mockImplementation((command: string) => {
			if (command === 'reveal_container_environment') return Promise.resolve('hunter2');
			return Promise.resolve(report);
		});

		const row = document.querySelector('[data-key="POSTGRES_PASSWORD"]') as HTMLElement;
		await fireEvent.click(row.querySelector('button') as HTMLButtonElement);

		await waitFor(() => expect(screen.getByTestId('revealed-value')).toBeTruthy());
		expect(invoke).toHaveBeenCalledWith('reveal_container_environment', {
			id: container.id,
			key: 'POSTGRES_PASSWORD',
		});
		// One key, one value. There is no call that returns the whole environment unmasked.
		expect(screen.getByTestId('revealed-value').textContent).toBe('hunter2');
	});

	it('has no reveal-everything button', async () => {
		mount();
		await screen.findByText('POSTGRES_PASSWORD');

		const labels = Array.from(document.querySelectorAll('button')).map((button) =>
			(button.textContent ?? '').toLowerCase(),
		);
		expect(labels.some((label) => label.includes('all'))).toBe(false);
	});

	it('puts a revealed value away again on request', async () => {
		mount();
		await screen.findByText('POSTGRES_PASSWORD');
		invoke.mockResolvedValue('hunter2');

		const row = () => document.querySelector('[data-key="POSTGRES_PASSWORD"]') as HTMLElement;
		await fireEvent.click(row().querySelector('button') as HTMLButtonElement);
		await waitFor(() => expect(screen.getByTestId('revealed-value')).toBeTruthy());

		await fireEvent.click(row().querySelector('button') as HTMLButtonElement);

		await waitFor(() => expect(screen.queryByTestId('revealed-value')).toBeNull());
		expect(document.body.innerHTML).not.toContain('hunter2');
	});

	it('does not offer to reveal a value that is empty', async () => {
		// There is nothing behind it, and a reveal that produced "" would read as a failure.
		mount();

		const row = await rowFor('EMPTY_SECRET');
		expect(row.querySelector('button')).toBeNull();
		expect(row.textContent).toContain('set to an empty value');
	});

	it('surfaces a failed reveal as an error instead of an empty value', async () => {
		mount();
		await screen.findByText('POSTGRES_PASSWORD');
		invoke.mockRejectedValue('POSTGRES_PASSWORD is no longer set on this container');

		const row = document.querySelector('[data-key="POSTGRES_PASSWORD"]') as HTMLElement;
		await fireEvent.click(row.querySelector('button') as HTMLButtonElement);

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('no longer set');
		expect(screen.queryByTestId('revealed-value')).toBeNull();
	});

	it('reports a container with nothing set as empty rather than as a failure', async () => {
		mount({ variables: [], masked: 0, guessed: true });

		await screen.findByText(/no environment variables set/);
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('shows a read failure as an error', async () => {
		invoke.mockRejectedValue('the daemon refused (HTTP 404): no such container');
		render(EnvPanel, { props: { container, onClose: () => {} } });

		const alert = await screen.findByRole('alert');
		expect(alert.textContent).toContain('no such container');
	});
});
