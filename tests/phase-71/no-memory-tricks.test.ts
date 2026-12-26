/**
 * Phase 71 — CLeanux does not "free" memory.
 *
 * Emptying the page cache frees nothing a program was waiting for: the kernel hands that memory
 * over on demand, and what was in it has to be read from the disk again. Home used to offer it,
 * behind a confirmation. It still says how much memory is cache, and offers no button for it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { vitalsRefresh } from '../../src/lib/stores/vitalsRefresh.svelte';
import { card, figureFor } from '../phase-61d3/homeQueries';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

beforeEach(() => {
	resetScanStores();
	vitalsRefresh.vitals = null;
	invoke.mockImplementation((command: string) => {
		if (command === 'list_filesystems') return Promise.resolve([]);
		if (command !== 'system_vitals') return Promise.resolve(null);
		return Promise.resolve({
			summary: {
				memory_total_kilobytes: 16_000_000,
				memory_available_kilobytes: 10_000_000,
				memory_free_kilobytes: 2_000_000,
				memory_cached_kilobytes: 4_000_000,
				swap_total_kilobytes: 0,
				swap_used_kilobytes: 0,
				load_average: [0.5, 0.4, 0.3],
				core_count: 4,
				nr_threads: 320
			},
			cpu_overall_percent: 42,
			cpu_per_core_percent: [10, 15, 8, 20],
			temperatures: [],
			has_baseline: true
		});
	});
});

afterEach(cleanup);

describe('memory on Home', () => {
	it('says how much is cache, and the only button of the card opens Applications', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		await waitFor(() => expect(figureFor(container, 'memory', 'Cache')).toBe('7.6 GB'));
		const buttons = within(card(container, 'memory')!).getAllByRole('button');
		expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
			expect.stringMatching(/^Memory .* — show running apps$/)
		]);
	});
});

describe('the interface', () => {
	it('never asks for the page cache to be dropped', () => {
		const root = join(__dirname, '../../src');
		const asking = readdirSync(root, { recursive: true, encoding: 'utf8' })
			.filter((name) => /\.(svelte|ts)$/.test(name) && !name.includes('docs/'))
			.filter((name) => readFileSync(join(root, name), 'utf8').includes('drop_page_cache'));
		expect(asking).toEqual([]);
	});
});
