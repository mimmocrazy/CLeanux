import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { homeBackend, EMPTY_CLEANUP, item, updateReport, upgrade } from '../phase-61c/fixtures';
import { cleanupScan, ensureScanned, resetScanStores, updatesScan } from '../../src/lib/stores/scans.svelte';
import { cleanupOrchestration } from '../../src/lib/stores/cleanupOrchestration.svelte';
import { updatesTabCounts } from '../../src/lib/headerFigures';
import { systemReportMarkdown } from '../../src/lib/systemReport';
import { needsAuthentication } from '../../src/lib/cleanerItems';
import App from '../../src/App.svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

function deferredReport() {
	let resolve!: (value: typeof report) => void;
	let reject!: (cause: Error) => void;
	const promise = new Promise<typeof report>((accept, fail) => {
		resolve = accept;
		reject = fail;
	});
	return { promise, resolve, reject };
}

const mb = 1024 * 1024;
const report = {
	...EMPTY_CLEANUP,
	dnf_cache: [item('editor.rpm', mb)],
	pacman_cache: [item('editor.pkg.tar.zst', 2 * mb)]
};
const updates = updateReport({
	apt_available: false,
	dnf_available: true, dnf: [upgrade('a')],
	pacman_available: true, pacman: [upgrade('b'), upgrade('c')]
});

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
	invoke.mockImplementation(homeBackend({
		load_preferences: async () => ({ onboarding_completed: true, refresh_seconds: 0, vitals_poll_ms: 0 }),
		scan_cleanup: async () => report,
		scan_updates: async () => updates,
		scan_leftover_app_data: async () => ({ snap: [], flatpak: [] })
	}));
});

afterEach(() => {
	cleanupOrchestration.cancelCleanupDelete();
	vi.useRealTimers();
});

async function openHome() {
	vi.useFakeTimers();
	render(App);
	await vi.advanceTimersByTimeAsync(0);
}

it('uses all detected package managers in Home, the rail, update tabs and exported report', async () => {
	await openHome();
	const summary = within(screen.getByRole('region', { name: 'Updates' }));
	expect(summary.getByText('DNF')).toBeInTheDocument();
	expect(summary.getByText('Pacman')).toBeInTheDocument();
	expect(summary.getByText('updates pending').parentElement).toHaveTextContent('3 updates pending');
	expect(screen.getByRole('button', { name: 'Updates' })).toHaveAccessibleDescription('3 updates pending');
	expect(updatesTabCounts(updatesScan.result)).toMatchObject({ dnf: { count: '1' }, pacman: { count: '2' } });
	expect(systemReportMarkdown()).toContain('Cleanup Reclaimable: 3.0 MB');
	expect(systemReportMarkdown()).toContain('Updates Pending: 3');
});

it('opens the reviewed files even after a different Cleaner tab and requires explicit pacman selection', async () => {
	await openHome();
	const rail = within(screen.getByRole('navigation', { name: 'Sections' }));
	await fireEvent.click(rail.getByRole('button', { name: 'Cleaner' }));
	await fireEvent.click(screen.getByRole('tab', { name: 'Leftovers' }));
	await fireEvent.click(rail.getByRole('button', { name: 'Home' }));
	await fireEvent.click(screen.getByRole('button', { name: 'Review 3.0 MB…' }));
	expect(screen.getByRole('tab', { name: 'System & Trash' })).toHaveAttribute('aria-selected', 'true');
	await fireEvent.click(screen.getByRole('button', { name: 'Select all safe' }));
	const archive = screen.getByRole('checkbox', { name: /editor.pkg.tar.zst/ });
	expect(archive).not.toBeChecked();
	await fireEvent.click(archive);
	await fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));
	expect(screen.getByRole('dialog')).toHaveTextContent('editor.pkg.tar.zst');
	expect(screen.getByRole('dialog')).toHaveTextContent('downgrade');
	expect(needsAuthentication('pacman_cache')).toBe(true);
	expect(invoke.mock.calls.some(([cmd]) => cmd === 'delete_cleanup_items')).toBe(false);
});

it('disables Refresh Cleaner until the manual scan finishes', async () => {
	await openHome();
	await fireEvent.click(screen.getByRole('button', { name: 'Cleaner' }));
	const refresh = screen.getByRole('button', { name: 'Refresh Cleaner' });
	const pending = deferredReport();
	invoke.mockImplementationOnce(() => pending.promise);
	await fireEvent.click(refresh);
	expect(refresh).toBeDisabled();
	pending.resolve(report);
	await vi.advanceTimersByTimeAsync(0);
	expect(refresh).toBeEnabled();
});

it('disables Select all safe when only Pacman archives are available', async () => {
	cleanupScan.set({ ...EMPTY_CLEANUP, pacman_cache: report.pacman_cache });
	await openHome();
	await fireEvent.click(screen.getByRole('button', { name: 'Cleaner' }));
	expect(screen.getByRole('button', { name: 'Select all safe' })).toBeDisabled();
	expect(screen.getByRole('checkbox', { name: /editor.pkg.tar.zst/ })).toBeEnabled();
});

it('ignores a late automatic scan after a manual refresh', async () => {
	const old = deferredReport();
	invoke.mockImplementationOnce(() => old.promise);
	const first = ensureScanned(cleanupScan, 'scan_cleanup');
	await cleanupOrchestration.scanCleanup();
	old.resolve({ ...report, cache: [item('stale', mb)] });
	await first;
	expect(cleanupScan.result).toEqual(report);
});

it('keeps a second scan active if a cleared scan fails late', async () => {
	const first = deferredReport();
	const next = deferredReport();
	invoke.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => next.promise);
	const before = ensureScanned(cleanupScan, 'scan_cleanup');
	cleanupScan.clear();
	const after = ensureScanned(cleanupScan, 'scan_cleanup');
	first.reject(new Error('stale'));
	await before;
	expect(cleanupScan.error).toBeNull();
	expect(cleanupScan.pending).toBe(true);
	next.resolve(report);
	await after;
	expect(cleanupScan.result).toEqual(report);
});

it('reports a failed package manager instead of claiming there are zero updates', async () => {
	updatesScan.set(updateReport({ dnf_available: true, dnf_error: 'Metadata unavailable' }));
	await openHome();
	expect(screen.getByText('Could not check DNF.')).toBeInTheDocument();
	expect(screen.getByText('Update count unavailable')).toBeInTheDocument();
	expect(systemReportMarkdown()).toContain('Incomplete update check: DNF');
	expect(systemReportMarkdown()).toContain('Updates Pending: unavailable');
});

it('submits only the reviewed Pacman paths and rescans the system cache once', async () => {
	cleanupOrchestration.requestCleanupDelete([{ category: 'pacman_cache', items: report.pacman_cache }]);
	await cleanupOrchestration.confirmCleanupDelete();
	expect(invoke.mock.calls).toEqual([
		['delete_cleanup_items', { category: 'pacman_cache', paths: [report.pacman_cache[0].path] }],
		['scan_cleanup'],
		['list_filesystems']
	]);
});

it('keeps the latest refresh busy if an earlier manual scan finishes first', async () => {
	const old = deferredReport();
	const latest = deferredReport();
	invoke.mockImplementationOnce(() => old.promise).mockImplementationOnce(() => latest.promise);
	const first = cleanupOrchestration.scanCleanup();
	const second = cleanupOrchestration.scanCleanup();
	old.resolve(report);
	await first;
	expect(cleanupScan.pending).toBe(true);
	expect(cleanupScan.result).toBeNull();
	latest.resolve(report);
	await second;
	expect(cleanupScan.pending).toBe(false);
	expect(cleanupScan.result).toEqual(report);
});
