/**
 * Phase 61C — the instrument strip: four ruled cells, each a way into the screen that owns it.
 *
 * - every cell has one link, named by what it shows and where it goes, and nothing else on the
 *   cell is clickable except the Memory cell's "Drop cache…";
 * - Disk draws a usage meter, never a sparkline: there is no history to plot, and a flat line
 *   would claim a trend that was never measured;
 * - the Memory cell's trace reads `vitalsRefresh.memHistory` — the store test beside this one
 *   pins how that series is sampled.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { homeBackend } from './fixtures';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	invoke.mockImplementation(homeBackend());
});

describe('each instrument links to its section', () => {
	it.each([
		[/^CPU 42% — show running apps$/, 'applications'],
		[/^Memory .+ in use — show running apps$/, 'applications'],
		[/^Disk — show storage$/, 'disk'],
		[/^Network — show open ports$/, 'ports']
	])('%s → %s', async (name, target) => {
		const onNavigate = vi.fn();
		render(HomeView, { props: { pollMs: 0, onNavigate } });
		await screen.findByText('42%');

		await fireEvent.click(screen.getByRole('button', { name }));

		expect(onNavigate).toHaveBeenCalledExactlyOnceWith(target);
	});

	it('gives each cell exactly one link', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		for (const cell of container.querySelectorAll('article.instrument')) {
			expect(cell.querySelectorAll('.cell-link')).toHaveLength(1);
		}
	});
});

describe('Disk draws a meter, not a trend', () => {
	it('renders a meter with the used share and no sparkline', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		const meter = await screen.findByRole('meter', { name: '/ is 60% full' });

		expect(meter).toHaveAttribute('aria-valuenow', '60');
		const disk = container.querySelector('article[data-metric=disk]')!;
		expect(disk.querySelector('.spark')).toBeNull();
	});
});

describe('the Memory cell', () => {
	it('plots memory in use over time beside the figure', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		const trace = container.querySelector('article[data-metric=memory] .plot');
		expect(trace).not.toBeNull();
		expect(trace!.innerHTML).toMatch(/Memory in use over the last \d+ readings/);
	});

	it('"Drop cache…" opens the confirmation and calls nothing privileged on its own', async () => {
		render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		await fireEvent.click(screen.getByRole('button', { name: 'Drop cache…' }));

		expect(await screen.findByRole('heading', { name: 'Clear the RAM page cache?' })).toBeInTheDocument();
		expect(invoke).not.toHaveBeenCalledWith('drop_page_cache');
	});
});
