/**
 * Phase 18B — what the Disk tab shows while it is measuring.
 *
 * The bare "Measuring…" line it replaced had two problems. It said nothing about whether
 * anything was happening, and it was one line tall, so a finished scan shoved the whole panel
 * down the moment it landed. What is pinned here is the fix and its one deliberate
 * consequence: while a scan runs, the *previous* scan's numbers are not on screen beside it.
 * They describe a filesystem the walk is in the middle of re-reading, and a stale total shown
 * as a current one is exactly the false statement this tab exists to avoid.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args)
}));

const DiskView = (await import('../../src/lib/DiskView.svelte')).default;

const ENTRY = {
	name: 'tester',
	path: '/home/tester',
	kind: 'directory',
	disk_bytes: 8_900_000,
	apparent_bytes: 9_400_000,
	entry_count: 120,
	unreadable: false,
	hard_linked: false,
	excluded_from_total: false,
	child_count: 1
};

const CHILD = { ...ENTRY, name: 'Downloads', path: '/home/tester/Downloads', child_count: 0 };

const SCAN = {
	summary: {
		root: '/home/tester',
		disk_bytes: 8_900_000,
		apparent_bytes: 9_400_000,
		entries_seen: 120,
		unreadable_count: 0,
		unreadable_examples: [],
		hard_links_deduplicated: 0,
		crossed_mounts_skipped: [],
		cancelled: false
	},
	level: { entry: ENTRY, children: [CHILD], breadcrumb: [ENTRY] },
	complete: true
};

/** A scan that does not resolve until the test says so, which is where the loading state lives. */
function heldScan() {
	let release!: (value: unknown) => void;
	const held = new Promise((resolve) => (release = resolve));
	invoke.mockImplementation((command: string) => {
		if (command === 'list_filesystems') return Promise.resolve([]);
		if (command === 'scan_disk') return held;
		if (command === 'disk_scan_progress') return Promise.resolve([412_003, 31_200_000_000]);
		return Promise.resolve(null);
	});
	return () => release(SCAN);
}

/**
 * Renders the view and starts a walk.
 *
 * Phase 18C moved the trigger off mount — the walk is the most expensive thing the app does,
 * so the user starts it. What this file pins is unchanged: what the tab shows *while* the walk
 * runs, and what it stops showing.
 *
 * Phase 31R: the folder `<Select>` opens on a real placeholder now, not pre-set to Home folder,
 * and `RefreshButton` stays disabled until a first pick is made — so starting that first walk is
 * choosing Home folder from the picker (which itself starts the scan, since Phase 31Q) rather
 * than a bare Refresh click on an already-selected root.
 */
async function renderAndScan() {
	const rendered = render(DiskView);
	await fireEvent.click(await screen.findByRole('combobox', { name: 'Folder to measure' }));
	await fireEvent.click(screen.getByRole('option', { name: 'Home folder' }));
	return rendered;
}

beforeEach(() => {
	invoke.mockReset();
});

describe('while a scan is running', () => {
	it('shows a progress bar that claims no percentage', async () => {
		heldScan();
		await renderAndScan();

		const bar = await screen.findByRole('progressbar', { name: 'Measuring disk usage' });
		expect(bar.getAttribute('aria-valuenow')).toBeNull();
	});

	it('reserves the space the tree will take instead of a single line of text', async () => {
		heldScan();
		const { container } = await renderAndScan();

		await screen.findByRole('progressbar');
		expect(container.querySelectorAll('.skeleton .bar').length).toBeGreaterThan(1);
	});

	it('reports the honest running figures once the backend has any', async () => {
		heldScan();
		await renderAndScan();

		expect(await screen.findByText(/Measured 412,003 items/)).toBeInTheDocument();
	});

	it('offers Cancel rather than Refresh', async () => {
		heldScan();
		await renderAndScan();

		expect(await screen.findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
	});

	it('does not show the empty state, which would read as "nothing here"', async () => {
		heldScan();
		await renderAndScan();

		await screen.findByRole('progressbar');
		// Phase 31Q: the copy changed from "Nothing measured yet" to an invitation to pick a
		// folder.
		expect(screen.queryByText(/Select a folder to analyze/)).toBeNull();
	});
});

describe('when the scan lands', () => {
	it('replaces the placeholder with the summary and the tree', async () => {
		const release = heldScan();
		const { container } = await renderAndScan();

		await screen.findByRole('progressbar');
		release();

		expect(await screen.findByText('Downloads')).toBeInTheDocument();
		await waitFor(() => expect(container.querySelectorAll('.skeleton .bar')).toHaveLength(0));
		expect(screen.queryByRole('progressbar', { name: 'Measuring disk usage' })).toBeNull();
	});
});

describe('when a re-scan starts over an existing result', () => {
	it('hides the previous totals rather than showing them beside a running measurement', async () => {
		let release!: (value: unknown) => void;
		let call = 0;
		invoke.mockImplementation((command: string) => {
			if (command === 'list_filesystems') return Promise.resolve([]);
			if (command === 'disk_scan_progress') return Promise.resolve([1, 1]);
			if (command === 'scan_disk') {
				call += 1;
				if (call === 1) return Promise.resolve(SCAN);
				return new Promise((resolve) => (release = resolve));
			}
			return Promise.resolve(null);
		});

		const { component } = await renderAndScan();
		await screen.findByText('Downloads');

		// Phase 61D: the header's Refresh calls the view's rescan().
		component.rescan();

		await waitFor(() => expect(screen.queryByText(/on disk/)).toBeNull());
		expect(screen.queryByText('Downloads')).toBeNull();
		expect(screen.getByRole('progressbar', { name: 'Measuring disk usage' })).toBeInTheDocument();

		release(SCAN);
		expect(await screen.findByText('Downloads')).toBeInTheDocument();
	});
});
