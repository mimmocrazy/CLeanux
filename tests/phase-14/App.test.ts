/**
 * Phase 14 — App-level consequences of the new Home tab: it is the default view on
 * launch, and the Applications tab's old memory/swap footer moved into Home's Memory
 * vitals card, so it must no longer render on Applications even when the backend still
 * sends `listing.system`.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		minimize: vi.fn(),
		toggleMaximize: vi.fn(),
		close: vi.fn(),
		isMaximized: vi.fn().mockResolvedValue(false),
		onResized: vi.fn().mockResolvedValue(vi.fn())
	})
}));

const SYSTEM = {
	memory_total_kilobytes: 16_000_000,
	memory_available_kilobytes: 10_000_000,
	swap_total_kilobytes: 2_000_000,
	swap_used_kilobytes: 100_000,
	memory_cached_kilobytes: 4_000_000,
	memory_free_kilobytes: 2_000_000,
	load_average: [0.5, 0.4, 0.3] as [number, number, number],
	core_count: 4
};

const LISTING = { groups: [], current_uid: 1000, has_inexact_memory: false, system: SYSTEM };

const PREFERENCES = {
	refresh_seconds: 5,
	sort_column: 'memory',
	sort_descending: true,
	show_system: false,
	system_overrides: {}
};

function respond(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return typeof value === 'function' ? value() : Promise.resolve(value);
		}
		switch (command) {
			case 'list_applications':
				return Promise.resolve(LISTING);
			case 'load_preferences':
				return Promise.resolve(PREFERENCES);
			default:
				return Promise.resolve(null);
		}
	});
}

describe('App (Phase 14)', () => {
	beforeEach(() => {
		invoke.mockReset();
		respond();
	});

	it('defaults to the Home tab on launch', async () => {
		render(App);

		expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /Run Smart Scan/ })).toBeInTheDocument();
	});

	it('no longer renders the memory/swap footer on the Applications tab', async () => {
		const { container } = render(App);
		await screen.findByRole('heading', { name: 'Home' });

		await fireEvent.click(screen.getByRole('button', { name: 'Applications' }));

		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Applications' })).toBeInTheDocument()
		);
		expect(container.querySelector('footer.summary')).not.toBeInTheDocument();
	});
});
