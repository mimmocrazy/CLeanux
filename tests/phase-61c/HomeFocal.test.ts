/**
 * Phase 61C — the Home focal: "X can be freed", and "N updates pending". Phase 64 makes the
 * first the window's own heading, over the slab of the disk it is a slice of.
 *
 * The truths pinned here:
 * - null and zero stay distinct. While a scan is still out, the focal says "Scanning…" and
 *   draws no figure or parts; a scan that found nothing says "0 B can be freed".
 * - the sentence under the figure lists only the categories that hold something, so an empty Trash is not
 *   drawn as a row of "0 B".
 * - "Review X…" names the figure it will review and only navigates to the Cleaner: Home never
 *   deletes anything itself.
 * - the updates figure splits by manager, from the same report the Updates screen reads.
 * - the Uiverse "Run Smart Scan" button is the verb only while there is no result to review.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeView from '../../src/lib/HomeView.svelte';
import { formatBytes } from '../../src/lib/format';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { EMPTY_CLEANUP, homeBackend, item, updateReport, upgrade } from './fixtures';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const never = () => new Promise<never>(() => {});

beforeEach(() => {
	resetScanStores();
	invoke.mockReset();
	invoke.mockImplementation(homeBackend());
});

function focal(container: HTMLElement) {
	return {
		freed: container.querySelector('.titles') as HTMLElement,
		updates: container.querySelector('.updates') as HTMLElement
	};
}

describe('null is never drawn as zero', () => {
	it('says "Scanning…" with no figure or parts while both scans are out', async () => {
		invoke.mockImplementation(homeBackend({ scan_cleanup: never, scan_updates: never }));
		const { container } = render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		const { freed, updates } = focal(container);
		expect(freed.querySelector('h2')).toHaveTextContent('Scanning…');
		expect(freed.querySelector('[data-figure]')).toBeNull();
		expect(freed).toHaveTextContent('Nothing is changed.');
		expect(freed).not.toHaveTextContent(/0 B/);
		expect(updates.querySelector('h2')).toHaveTextContent('Scanning…');
		expect(updates.querySelector('.managers')).toBeNull();
		expect(updates).not.toHaveTextContent(/\b0\b/);
	});

	it('says "0 B can be freed" — a result, not a placeholder — when the scan found nothing', async () => {
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		const { freed } = focal(container);
		await vi.waitFor(() => expect(freed.querySelector('h2')).toHaveTextContent('0 B can be freed'));
		expect(freed.querySelector('.lede')).toHaveTextContent('already empty');
	});

	it('names a failed scan as failed, with the reason, and draws no figure', async () => {
		invoke.mockImplementation(
			homeBackend({
				scan_cleanup: () => Promise.reject('permission denied on ~/.cache'),
				scan_updates: () => Promise.reject('apt lock held')
			})
		);
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		const { freed, updates } = focal(container);
		await vi.waitFor(() => expect(freed.querySelector('h2')).toHaveTextContent('Scan failed'));
		expect(freed).toHaveTextContent('permission denied on ~/.cache');
		await vi.waitFor(() => expect(updates.querySelector('h2')).toHaveTextContent('Scan failed'));
		expect(updates).toHaveTextContent('apt lock held');
		expect(updates.querySelector('.managers')).toBeNull();
	});
});

describe('the cleanup figure and its parts', () => {
	const REPORT = {
		cache: [item('thumbnails', 1_500_000_000), item('pip', 500_000_000)],
		trash: [],
		apt_archives: [item('firefox_1.0_amd64.deb', 300_000_000)]
	};

	it('lists only the parts that hold something, each with its size', async () => {
		invoke.mockImplementation(homeBackend({ scan_cleanup: () => Promise.resolve(REPORT) }));
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		await vi.waitFor(() =>
			expect(container.querySelector('.titles .lede')).toHaveTextContent(
				`${formatBytes(2_000_000_000)} user cache, ${formatBytes(300_000_000)} package downloads.`
			)
		);
		expect(container.querySelector('.titles')).not.toHaveTextContent('Trash');
	});

	it('offers "Review X…" with the total, and only navigates to the Cleaner', async () => {
		invoke.mockImplementation(homeBackend({ scan_cleanup: () => Promise.resolve(REPORT) }));
		const onNavigate = vi.fn();
		render(HomeView, { props: { pollMs: 0, onNavigate } });

		const review = await screen.findByRole('button', { name: `Review ${formatBytes(2_300_000_000)}…` });
		invoke.mockClear();
		await fireEvent.click(review);

		expect(onNavigate).toHaveBeenCalledExactlyOnceWith('cleaner');
		// Reviewing is a navigation, never a deletion: no IPC at all from the click.
		expect(invoke).not.toHaveBeenCalled();
	});

	it('names the scan the figure came from', async () => {
		invoke.mockImplementation(homeBackend({ scan_cleanup: () => Promise.resolve(REPORT) }));
		render(HomeView, { props: { pollMs: 0 } });

		await vi.waitFor(() =>
			expect(screen.getByTitle(/Found at \d{2}:\d{2} in your user cache/)).toBeInTheDocument()
		);
	});
});

describe('the updates figure', () => {
	it('counts every pending update and splits it by manager', async () => {
		invoke.mockImplementation(
			homeBackend({
				scan_updates: () =>
					Promise.resolve(
						updateReport({
							apt: [upgrade('libc6'), upgrade('openssl')],
							snaps: [
								{ name: 'firefox', version: '2', revision: '1', size: '80MB', publisher: 'mozilla', notes: '' }
							]
						})
					)
			})
		);
		const { container } = render(HomeView, { props: { pollMs: 0 } });

		const updates = focal(container).updates;
		await vi.waitFor(() => expect(updates.querySelector('h2')).toHaveTextContent('3 updates pending'));
		const managers = [...updates.querySelectorAll('.managers > div')].map((row) => [
			row.querySelector('dt')?.textContent?.trim(),
			row.querySelector('dd')?.textContent?.trim()
		]);
		expect(managers).toEqual([
			['APT', '2'],
			['Snap', '1'],
			['Flatpak', '0']
		]);
	});
});

describe('the Smart Scan button is the verb only before there is a result', () => {
	it('shows "Run Smart Scan" while nothing has been measured yet', async () => {
		invoke.mockImplementation(homeBackend({ scan_cleanup: never, scan_updates: never }));
		render(HomeView, { props: { pollMs: 0 } });
		await screen.findByText('42%');

		expect(screen.getByRole('button', { name: /Run Smart Scan/ })).toBeInTheDocument();
	});

	it('gives way to the review verb once a result is on screen', async () => {
		invoke.mockImplementation(homeBackend({ scan_cleanup: () => Promise.resolve(EMPTY_CLEANUP) }));
		render(HomeView, { props: { pollMs: 0 } });

		await screen.findByRole('button', { name: 'Open Cleaner' });
		expect(screen.queryByRole('button', { name: /Run Smart Scan/ })).toBeNull();
	});
});
