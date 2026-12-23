/**
 * Phase 7 — the frontend half of the deep-review fixes.
 *
 * All of them are the same mistake in different places: a failure written into the variable
 * the UI renders as a *success*. The styling is not decoration — a red line and a grey line
 * are how this app distinguishes "this happened" from "this did not", so a failure shown as
 * a status is a false statement about the system, which is the one thing this project must
 * not make. The assertions therefore check the class, not only the text.
 *
 * Phase 31F: `App.svelte` now shows a full-screen boot loader until `load_preferences`
 * settles, so the nav rail's own buttons ("Cleaner", "Applications") do not exist in the DOM
 * the instant `render(App)` returns — `screen.getByRole(...)` would throw synchronously.
 * `findByRole` is used for the very first click in each test below so it waits out that one
 * microtask turn instead.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (...args: unknown[]) => invoke(...args),
}));

const App = (await import('../../src/App.svelte')).default;
const PortsView = (await import('../../src/lib/PortsView.svelte')).default;

const PREFERENCES = {
	refresh_seconds: 5,
	sort_column: 'memory',
	sort_descending: true,
	show_system: false,
	system_overrides: {},
	onboarding_completed: true,
};

const LISTING = {
	groups: [
		{
			key: 'desktop:example',
			name: 'Example',
			icon: null,
			icon_data_uri: null,
			origin: { kind: 'deb' },
			signal: 'cgroup_app',
			processes: [
				{
					pid: 4321,
					ppid: 1,
					label: 'main',
					uid: 1000,
					start_time: 9900,
					memory_kilobytes: 100_000,
					memory_exact: true,
					exe: '/usr/bin/example',
					cpu_percent: 1,
				},
			],
			memory_kilobytes: 100_000,
			memory_exact: true,
			is_system: false,
			cpu_percent: 1,
			started_ticks: 60_000,
		},
	],
	current_uid: 1000,
	has_inexact_memory: false,
	has_cpu_baseline: true,
	boot_time_epoch: 1_784_711_569,
	ticks_per_second: 100,
	system: null,
};

const CACHE_ITEM = {
	path: '/home/tester/.cache/thumbnails',
	name: 'thumbnails',
	size_bytes: 4096,
	original_path: null,
};

const CLEANUP_REPORT = { cache: [CACHE_ITEM], trash: [], apt_archives: [] };

/** The user's own dev server: the one socket "Free port" is offered for. */
const DEV_SERVER = {
	protocol: 'tcp',
	local: '127.0.0.1:8080',
	remote: null,
	state: 'listen',
	uid: 1000,
	inode: 53180,
	holders: [{ pid: 2000, comm: 'python3', start_time: 4500 }],
};

const SCAN = {
	sockets: [DEV_SERVER],
	summary: { total: 1, listening: 1, unattributed: 0, unattributed_other_user: 0 },
	current_uid: 1000,
	unattributed_inodes: [],
	tables_unavailable: [],
};

/** Answers every command App asks for on mount, with per-test overrides on top. */
function respond(overrides: Record<string, unknown> = {}) {
	invoke.mockImplementation((command: string) => {
		if (command in overrides) {
			const value = overrides[command];
			return typeof value === 'function' ? value() : Promise.resolve(value);
		}
		switch (command) {
			case 'load_preferences':
			case 'save_preferences':
				return Promise.resolve(PREFERENCES);
			case 'list_applications':
				return Promise.resolve(LISTING);
			case 'process_metrics':
				return Promise.resolve({
					io: {},
					fds: {},
					has_io_baseline: false,
					processes_total: 1,
					processes_measured: 0,
				});
			case 'scan_cleanup':
				return Promise.resolve(CLEANUP_REPORT);
			case 'scan_sockets':
				return Promise.resolve(SCAN);
			case 'package_managers_available':
				return Promise.resolve({ flatpak: false, snap: false });
			default:
				return Promise.resolve(null);
		}
	});
}

beforeEach(() => {
	invoke.mockReset();
});

describe('a failed cleanup is reported as a failure', () => {
	it('shows the refusal as an error, not as a status line', async () => {
		respond({
			delete_cleanup_items: () => Promise.reject('the directory is read-only'),
		});

		render(App);

		await fireEvent.click(await screen.findByRole('button', { name: 'Cleaner' }));
		// Phase 31S: "Cache & Trash" was renamed "System & Trash" when Cleaner split into
		// sub-tabs. Phase 61C: the per-category "Clean Selected" became the selection bar's
		// "Delete…", which opens the same preview.
		await fireEvent.click(screen.getByRole('tab', { name: 'System & Trash' }));

		const item = await screen.findByText('thumbnails');
		await fireEvent.click(item.closest('label')!.querySelector('input')!);
		await fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));

		// Phase 34 (FE-M2): cache is reinstallable, so its confirm dialog uses a plain
		// click-to-confirm button rather than the hold-to-delete friction reserved for
		// leftover app data and large files.
		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

		const failure = await screen.findByText(/read-only/);
		expect(failure.className).toContain('error');
		expect(failure.className).not.toContain('status');
	});

	it('shows a successful deletion as a status', async () => {
		respond({
			delete_cleanup_items: () => Promise.resolve('Deleted 1 item(s), freeing 4096 bytes'),
		});

		render(App);

		await fireEvent.click(await screen.findByRole('button', { name: 'Cleaner' }));
		await fireEvent.click(screen.getByRole('tab', { name: 'System & Trash' }));

		const item = await screen.findByText('thumbnails');
		await fireEvent.click(item.closest('label')!.querySelector('input')!);
		await fireEvent.click(screen.getByRole('button', { name: 'Delete…' }));

		// Phase 34 (FE-M2): see the note above — cache uses a plain confirm button.
		await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

		const done = await screen.findByText(/freeing 4\.0 kB/);
		expect(done.className).toContain('status');
	});
});

describe('a failed termination is reported as a failure', () => {
	it('styles the failure as an error', async () => {
		respond({ terminate_process: () => Promise.reject('operation not permitted') });

		render(App);

		await fireEvent.click(await screen.findByRole('button', { name: 'Applications' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Quit' }));
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Quit' }));

		const failure = await screen.findByText(/could not be quit/);
		expect(failure.className).toContain('error');
		expect(failure.className).not.toContain('status');
	});

	it('still styles a success as a status', async () => {
		respond({ terminate_process: () => Promise.resolve(null) });

		render(App);

		await fireEvent.click(await screen.findByRole('button', { name: 'Applications' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Quit' }));
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Quit' }));

		const done = await screen.findByText(/Asked 1 process to quit/);
		expect(done.className).toContain('status');
	});
});

describe('a failure never sits below a stale success', () => {
	it('clears the last success when freeing a port fails', async () => {
		let attempts = 0;
		respond({
			terminate_process: () => {
				attempts += 1;
				return attempts === 1
					? Promise.resolve('Signalled 1 process.')
					: Promise.reject('that process is already gone');
			},
		});

		render(PortsView);

		// The first release succeeds and leaves a status line on screen.
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Free port 127.0.0.1:8080' })
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Quit' }));
		await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());

		// The second fails. The success must not still be sitting above the failure, saying
		// something happened that did not.
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Free port 127.0.0.1:8080' })
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Quit' }));

		await waitFor(() =>
			expect(screen.getByRole('alert').textContent).toContain('already gone')
		);
	});
});
