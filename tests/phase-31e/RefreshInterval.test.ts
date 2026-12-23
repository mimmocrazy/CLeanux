/**
 * Phase 31E, item 3 — the Home dashboard's own refresh-interval control: one control, Off
 * included, wired to milliseconds.
 *
 * Phase 61B rewrote the control and this file with it. The four "Neon Pill" buttons became a
 * quiet `Select` ("Auto-refresh · 5 s"): the lit Off pill was the brightest thing on Home, a
 * paused view's loudest element. The pill CSS assertions this file carried are retired with the
 * pills; the behaviour they sat beside — the same four intervals, Off reporting 0, the one in
 * force marked — is kept, read through the select's own roles.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import RefreshInterval from '../../src/lib/RefreshInterval.svelte';

const trigger = () => screen.getByRole('combobox', { name: 'Automatic refresh' });

async function open() {
	await fireEvent.click(trigger());
	return screen.getAllByRole('option');
}

describe('RefreshInterval (Phase 31E, rewritten in 61B): behaviour', () => {
	it('offers Off, 2 s, 5 s and 10 s, milliseconds converted to the seconds a person reads', async () => {
		render(RefreshInterval, { milliseconds: 5000, onChange: vi.fn() });
		expect((await open()).map((option) => option.textContent?.trim())).toEqual(['Off', '2 s', '5 s', '10 s']);
	});

	it('names the interval in force on the closed control', () => {
		render(RefreshInterval, { milliseconds: 5000, onChange: vi.fn() });
		expect(trigger()).toHaveTextContent('5 s');
	});

	it('marks the option matching milliseconds as selected', async () => {
		render(RefreshInterval, { milliseconds: 10000, onChange: vi.fn() });
		const selected = (await open()).filter((option) => option.getAttribute('aria-selected') === 'true');
		expect(selected.map((option) => option.textContent?.trim())).toEqual(['10 s']);
	});

	it('reads Off when milliseconds is 0', () => {
		render(RefreshInterval, { milliseconds: 0, onChange: vi.fn() });
		expect(trigger()).toHaveTextContent('Off');
	});

	it('reports 0 for Off and the raw millisecond value for every other interval', async () => {
		const onChange = vi.fn();
		render(RefreshInterval, { milliseconds: 5000, onChange });

		await open();
		await fireEvent.click(screen.getByRole('option', { name: 'Off' }));
		await open();
		await fireEvent.click(screen.getByRole('option', { name: '2 s' }));

		// Off reports 0 rather than some very large interval: the backend stores 0 as "paused".
		expect(onChange.mock.calls.map(([ms]) => ms)).toEqual([0, 2000]);
	});

	it('shows an interval it does not offer as itself, never as Off while the view keeps polling', async () => {
		render(RefreshInterval, { milliseconds: 3000, onChange: vi.fn() });
		expect(trigger()).toHaveTextContent('3 s');
		expect((await open()).map((option) => option.textContent?.trim())).toContain('3 s');
	});

	it('will not open while disabled, so a dialog cannot be talked over', async () => {
		render(RefreshInterval, { milliseconds: 5000, onChange: vi.fn(), disabled: true });
		await fireEvent.click(trigger());
		expect(screen.queryByRole('listbox')).toBeNull();
	});
});
