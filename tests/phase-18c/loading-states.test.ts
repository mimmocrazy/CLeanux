/**
 * Phase 18C — one loading state, worn by every view that has one.
 *
 * Each scanning view used to announce itself with a single line of bare text: "Reading
 * /proc/net…", "Checking installed package managers…", "Reading dpkg's database…". Two problems, and
 * the second is the one worth the components. The line says nothing about whether anything is
 * still happening — a stalled scan and a working one look identical. And it is one line tall,
 * so the result shoves the whole panel down the moment it lands, moving whatever the user had
 * just aimed at.
 *
 * 18B built `ProgressBar` and `Skeleton` for the Disk tab. This pins them onto the rest: a bar
 * that claims no percentage it cannot know, a caption carrying the same sentence the bare line
 * used to, and placeholder rows holding the space the result will take.
 *
 * The placeholder stands in only when there is nothing to stand in for. A refresh over an
 * existing list keeps the list — those rows were read a moment ago and the button already says
 * "Refreshing…", so blanking the view would cost the user their place for no honesty gained.
 * The Disk tab is the documented exception, and `tests/phase-18b/DiskViewLoading.test.ts` says
 * why: there, the stale figure describes a filesystem the walk is in the middle of re-reading.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args)
}));

const CleanupView = (await import('../../src/lib/CleanupView.svelte')).default;
const DpkgView = (await import('../../src/lib/DpkgView.svelte')).default;
const PortsView = (await import('../../src/lib/PortsView.svelte')).default;
const StartupView = (await import('../../src/lib/StartupView.svelte')).default;
const UpdatesView = (await import('../../src/lib/UpdatesView.svelte')).default;

/** Leaves one command hanging, which is where the loading state lives. */
function hold(command: string, answers: Record<string, unknown> = {}) {
	let release!: (value: unknown) => void;
	const held = new Promise((resolve) => (release = resolve));
	invoke.mockImplementation((name: string) => {
		if (name === command) return held;
		return Promise.resolve(name in answers ? answers[name] : null);
	});
	return (value: unknown) => release(value);
}

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

describe('every view says it is working the same way', () => {
	it('Ports shows a bar and placeholder rows, not a line of text', async () => {
		hold('scan_sockets');
		const { container } = render(PortsView);

		const bar = await screen.findByRole('progressbar', { name: 'Scanning sockets' });
		// Indeterminate, and staying that way: `/proc/net` does not report how far along it is,
		// so any percentage here would be invented to look reassuring.
		expect(bar.getAttribute('aria-valuenow')).toBeNull();
		expect(await screen.findByText('Reading /proc/net…')).toBeInTheDocument();
		expect(container.querySelectorAll('.skeleton .bar').length).toBeGreaterThan(1);
		expect(screen.queryByText(/nothing scanned yet/i)).toBeNull();
	});

	it('Startup shows a bar and placeholder rows', async () => {
		hold('scan_startup', { startup_available: true });
		const { container } = render(StartupView);

		const bar = await screen.findByRole('progressbar', { name: 'Scanning startup items' });
		expect(bar.getAttribute('aria-valuenow')).toBeNull();
		expect(await screen.findByText('Reading login items and systemd units…')).toBeInTheDocument();
		expect(container.querySelectorAll('.skeleton .bar').length).toBeGreaterThan(1);
	});

	it('Updates shows a bar and placeholder rows while its scan runs', async () => {
		// Phase 61D: no in-view Refresh to press — the scan on mount is what is held here.
		hold('scan_updates', { updates_available: true });
		const { container } = render(UpdatesView);

		const bar = await screen.findByRole('progressbar', { name: 'Scanning for updates' });
		expect(bar.getAttribute('aria-valuenow')).toBeNull();
		expect(await screen.findByText('Checking installed package managers…')).toBeInTheDocument();
		expect(container.querySelectorAll('.skeleton .bar').length).toBeGreaterThan(1);
	});

	it('Cleaner shows a bar and placeholder rows', async () => {
		const { container } = render(CleanupView, {
			props: { section: 'cache', report: null, loading: true, onScan: () => {}, onRequestDelete: () => {} }
		});

		const bar = await screen.findByRole('progressbar', { name: 'Scanning cleanable items' });
		expect(bar.getAttribute('aria-valuenow')).toBeNull();
		expect(screen.getByText('Reading cache, Trash and package archives…')).toBeInTheDocument();
		expect(container.querySelectorAll('.skeleton .bar').length).toBeGreaterThan(1);
	});

	it('Residual packages shows a bar and placeholder rows', async () => {
		const { container } = render(DpkgView, {
			props: { packages: null, loading: true, onScan: () => {}, onRequestPurge: () => {} }
		});

		const bar = await screen.findByRole('progressbar', {
			name: 'Scanning residual packages'
		});
		expect(bar.getAttribute('aria-valuenow')).toBeNull();
		expect(screen.getByText('Reading dpkg’s database…')).toBeInTheDocument();
		expect(container.querySelectorAll('.skeleton .bar').length).toBeGreaterThan(1);
	});
});

describe('the placeholder is scenery, and the empty state is not', () => {
	it('says plainly that nothing has been scanned once the view is idle', async () => {
		const release = hold('scan_sockets');
		const { container } = render(PortsView);
		await screen.findByRole('progressbar');

		release({
			sockets: [],
			summary: { listening: 0, total: 0, unidentified: 0, owned_by_others: 0, identified: 0 },
			tables_unavailable: [],
			current_uid: 1000
		});

		await waitFor(() =>
			expect(container.querySelectorAll('.skeleton .bar')).toHaveLength(0)
		);
		expect(screen.queryByRole('progressbar')).toBeNull();
	});

	it('hides the placeholder rows from screen readers, which cannot use them', async () => {
		hold('scan_sockets');
		const { container } = render(PortsView);
		await screen.findByRole('progressbar');

		// Eight empty boxes announced one after another is worse than silence. The real status
		// is the bar's caption, which is `aria-live`.
		expect(container.querySelector('.skeleton')?.getAttribute('aria-hidden')).toBe('true');
	});
});
