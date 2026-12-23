/**
 * Phase 4 — the tab holding both package-manager cards.
 *
 * What matters here is that removal never happens without the confirmation dialog in between.
 * Phase 23A reversed this file's other original claim: both managers now scan automatically on
 * mount (see `tests/phase-4/PackagesView.test.ts` history and `docs/phases/phase-18c.md`), so
 * the scans it must never confuse are the automatic one and the explicit Refresh, not "on
 * mount" versus "on request".
 *
 * Phase 33 added a third automatic scan, `scan_installed_apps`, ahead of the two above —
 * every `invoke` mock here must answer it with an array, never fall through to the snap
 * report fallback that predates it (an object handed to `InstalledAppsCard` in place of a
 * list throws inside its `$derived` filters, well before any of this file's own assertions
 * run). `InstalledAppsCard`'s own behaviour is `tests/phase-33/InstalledAppsCard.test.ts`'s
 * job; this file only needs it to stay out of the way.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Module-level stores outlive the components that read them, which is the point — and the
// reason a test must start from a known-empty one rather than inheriting the previous test's.
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const PackagesView = (await import('../../src/lib/PackagesView.svelte')).default;

const AVAILABLE = { flatpak: true, snap: true };

const SNAP_REPORT = {
	revisions: [
		{
			name: 'brave',
			revision: '658',
			selector: 'brave:658',
			version: '1.92.143',
			channel: 'latest/stable',
			size_bytes: 211_050_496,
			is_active: false
		}
	],
	total_bytes: 211_050_496
};

/**
 * Waits for the snap revisions that Phase 23A's auto-scan fetches on mount.
 *
 * Nothing here clicks Refresh any more: mounting the view already starts `scan_snap_revisions`
 * whenever the probe found snap installed, so a test that needs revisions on screen only has to
 * wait for them. Tests that specifically exercise the Refresh button do so explicitly.
 */
async function waitForRevisions() {
	await waitFor(() => expect(screen.getByText('brave')).toBeInTheDocument());
}

describe('PackagesView', () => {
	beforeEach(() => {
		invoke.mockReset();
		resetScanStores();
	});

	// Phase 23A reversed 18C's policy for this tab: the probe still comes first, because it
	// alone decides whether a card offers a scan button or a "Not installed" badge, but both
	// scans now follow automatically rather than waiting for their own card's click.
	it('probes for the two managers on mount, then scans each one automatically', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'package_managers_available') return Promise.resolve(AVAILABLE);
			if (command === 'scan_installed_apps') return Promise.resolve([]);
			return Promise.resolve(SNAP_REPORT);
		});
		render(PackagesView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('package_managers_available'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_snap_revisions'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('scan_flatpak_unused'));
	});

	it('scans neither manager automatically when neither is installed', async () => {
		invoke.mockImplementation((command: string) =>
			command === 'scan_installed_apps'
				? Promise.resolve([])
				: Promise.resolve({ flatpak: false, snap: false })
		);
		render(PackagesView);

		await waitFor(() => expect(invoke).toHaveBeenCalledWith('package_managers_available'));
		expect(invoke).not.toHaveBeenCalledWith('scan_snap_revisions');
		expect(invoke).not.toHaveBeenCalledWith('scan_flatpak_unused');
	});

	it('re-scans both managers when the page header refreshes, on top of the automatic scan', async () => {
		// Phase 61C moved Refresh from each card to the page header, which calls this export.
		invoke.mockImplementation((command: string) => {
			if (command === 'package_managers_available') return Promise.resolve(AVAILABLE);
			if (command === 'scan_installed_apps') return Promise.resolve([]);
			return Promise.resolve(SNAP_REPORT);
		});
		const { component } = render(PackagesView);
		await waitForRevisions();

		component.refresh();

		await waitFor(() =>
			expect(
				invoke.mock.calls.filter(([command]) => command === 'scan_snap_revisions')
			).toHaveLength(2)
		);
		expect(
			invoke.mock.calls.filter(([command]) => command === 'scan_flatpak_unused')
		).toHaveLength(2);
	});

	it('says so for a manager this machine does not have, and scans nothing for it', async () => {
		invoke.mockImplementation((command: string) =>
			command === 'scan_installed_apps'
				? Promise.resolve([])
				: Promise.resolve({ flatpak: false, snap: false })
		);
		const { component } = render(PackagesView);

		await waitFor(() =>
			expect(screen.getByText(/Snap is not installed/)).toBeInTheDocument()
		);
		expect(screen.getByText(/Flatpak is not installed/)).toBeInTheDocument();

		component.refresh();
		expect(invoke).not.toHaveBeenCalledWith('scan_snap_revisions');
		expect(invoke).not.toHaveBeenCalledWith('scan_flatpak_unused');
	});

	it('confirms before removing anything', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'package_managers_available') return Promise.resolve(AVAILABLE);
			if (command === 'scan_installed_apps') return Promise.resolve([]);
			return Promise.resolve(SNAP_REPORT);
		});
		render(PackagesView);

		await waitForRevisions();

		await fireEvent.click(screen.getAllByRole('checkbox')[0]);
		await fireEvent.click(screen.getByRole('button', { name: 'Remove…' }));

		// The dialog is up, and nothing has been removed yet.
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		expect(invoke).not.toHaveBeenCalledWith('remove_snap_revisions', expect.anything());
	});

	it('cancelling the dialog removes nothing', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'package_managers_available') return Promise.resolve(AVAILABLE);
			if (command === 'scan_installed_apps') return Promise.resolve([]);
			return Promise.resolve(SNAP_REPORT);
		});
		render(PackagesView);

		await waitForRevisions();

		await fireEvent.click(screen.getAllByRole('checkbox')[0]);
		await fireEvent.click(screen.getByRole('button', { name: 'Remove…' }));
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(invoke).not.toHaveBeenCalledWith('remove_snap_revisions', expect.anything());
	});

	it('sends exactly the confirmed selectors, and nothing broader', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'package_managers_available') return Promise.resolve(AVAILABLE);
			if (command === 'scan_installed_apps') return Promise.resolve([]);
			if (command === 'remove_snap_revisions') return Promise.resolve('Removed 1 revision');
			return Promise.resolve(SNAP_REPORT);
		});
		render(PackagesView);

		await waitForRevisions();

		await fireEvent.click(screen.getAllByRole('checkbox')[0]);
		await fireEvent.click(screen.getByRole('button', { name: 'Remove…' }));
		await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
		await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith('remove_snap_revisions', {
				selectors: ['brave:658']
			})
		);
	});

	it('reports a backend failure instead of pretending it worked', async () => {
		invoke.mockImplementation((command: string) =>
			command === 'package_managers_available'
				? Promise.resolve(AVAILABLE)
				: Promise.reject('snapd is not answering')
		);
		render(PackagesView);

		// The automatic first scan fails, so the failure is the list — not a silent empty one.
		await waitFor(() => expect(screen.getAllByRole('alert')[0]).toHaveTextContent(/snapd/));
		expect(screen.queryByText(/No old revisions/)).not.toBeInTheDocument();
	});
});
