/**
 * Phase 61C — Home's secondary actions live in the page header.
 *
 * - Refresh on Home is Smart Scan's rescan: the same run as the button, into the same shared
 *   stores, so the header never re-reads something the focal does not show.
 * - Export system report is an icon button beside it. The toast names the file it wrote, not a
 *   folder — where a download lands is the webview's decision, not something to claim.
 * - The report says "not scanned" for a figure that was never measured, never 0.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { exportSystemReport, systemReportMarkdown } from '../../src/lib/systemReport';
import { toasts } from '../../src/lib/toasts.svelte';
import { homeBackend } from './fixtures';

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

const PREFERENCES = {
	refresh_seconds: 0,
	sort_column: 'memory',
	sort_descending: true,
	show_system: false,
	system_overrides: {},
	onboarding_completed: true,
	ui_scale: 1.0,
	vitals_poll_ms: 0,
	big_files_min_size_bytes: 100 * 1024 * 1024
};

beforeEach(() => {
	resetScanStores();
	toasts.toasts = [];
	invoke.mockReset();
	invoke.mockImplementation(
		homeBackend({ load_preferences: () => Promise.resolve(PREFERENCES) })
	);
	URL.createObjectURL = vi.fn(() => 'blob:cleanux-report');
	URL.revokeObjectURL = vi.fn();
	// jsdom cannot follow a download link; the click itself is what the page does.
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

function scanCalls() {
	return invoke.mock.calls.filter(([command]) => command === 'scan_cleanup').length;
}

describe('the Home page header', () => {
	it('re-runs Smart Scan from Refresh', async () => {
		render(App);
		await screen.findByRole('button', { name: 'Open Cleaner' });
		expect(scanCalls()).toBe(1);

		await fireEvent.click(screen.getByRole('button', { name: /^Refresh / }));

		await vi.waitFor(() => expect(scanCalls()).toBe(2));
		expect(invoke).toHaveBeenCalledWith('scan_updates');
	});

	it('exports the report from an icon button and names the file it wrote', async () => {
		render(App);
		await screen.findByRole('button', { name: 'Open Cleaner' });

		await fireEvent.click(screen.getByRole('button', { name: 'Export system report' }));

		expect(URL.createObjectURL).toHaveBeenCalledOnce();
		const messages = toasts.toasts.map((t) => t.message);
		expect(messages).toHaveLength(1);
		expect(messages[0]).toMatch(/^Report exported as CLeanux_Report_[\dT-]+Z\.md$/);
		expect(messages[0]).not.toMatch(/Downloads/);
	});
});

describe('systemReportMarkdown', () => {
	it('writes "not scanned" for figures nobody measured', () => {
		const report = systemReportMarkdown(new Date('2026-10-13T09:00:00Z'));

		expect(report).toContain('- Cleanup Reclaimable: not scanned');
		expect(report).toContain('- Updates Pending: not scanned');
	});

	it('names the download after the moment it was taken', () => {
		const filename = exportSystemReport(new Date('2026-10-13T09:00:00.000Z'));

		expect(filename).toBe('CLeanux_Report_2026-10-13T09-00-00-000Z.md');
		expect(toasts.toasts.at(-1)?.message).toBe(`Report exported as ${filename}`);
	});
});
