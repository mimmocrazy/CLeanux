import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import { EMPTY_CLEANUP, VITALS, filesystem, updateReport } from '../phase-61c/fixtures';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));

// Each tab may read state. A tour that never confirms an operation must not
// issue commands outside this explicit list, including on subsequent visits.
const answers: Record<string, unknown> = {
	load_preferences: {
		onboarding_completed: true, ui_scale: 1, refresh_seconds: 5, vitals_poll_ms: 0,
		sort_column: 'memory', sort_descending: true, system_overrides: {}, show_system: false,
		big_files_min_size_bytes: 104857600
	},
	detect_distro: { family: 'Debian', raw: 'debian' },
	package_managers_available: { dpkg: true, dnf: true, pacman: true, snap: true, flatpak: true },
	system_vitals: VITALS,
	list_filesystems: [filesystem()],
	last_disk_scan: null,
	list_applications: { groups: [], current_uid: 1000, has_inexact_memory: false, system: VITALS.summary },
	process_metrics: { io: {}, fds: {}, processes_total: 0, processes_measured: 0 },
	scan_installed_apps: [],
	unread_app_sources: [],
	startup_available: true,
	scan_startup: { autostart: [], user_units: [], system_units: [], desktop: 'GNOME' },
	scan_cleanup: EMPTY_CLEANUP,
	scan_dev_caches: { rust: [], node: [], python: [] },
	scan_leftover_app_data: { snap: [], flatpak: [] },
	scan_large_files: [],
	scan_snap_revisions: { revisions: [], total_bytes: 0 },
	scan_flatpak_unused: { user: [], system: [] },
	scan_residual_configs: [],
	updates_available: true,
	scan_updates: updateReport({ dnf_available: true, dnf: [], pacman_available: true, pacman: [] }),
	scan_sockets: {
		current_uid: 1000, sockets: [], tables_unavailable: [], unattributed_inodes: [],
		summary: { total: 0, listening: 0, unattributed: 0, unattributed_other_user: 0 }
	},
	docker_status: { availability: 'ready', supported: true, socket: '/test/docker.sock', api_version: '1.47' },
	list_containers: { stacks: [], unreadable: 0 },
	scan_docker_cleanup: { volumes: [], images: [], build_cache: { entries: [], reclaimable_bytes: 0, in_use_bytes: 0 }, sizes_unknown: 0 },
	stop_container_stream: null
};

const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command).length;
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(async () => {
	vi.useFakeTimers();
	resetScanStores();
	invoke.mockReset().mockImplementation(async (command: string) => answers[command]);
	render(App);
	await settle();
});

afterEach(() => vi.useRealTimers());

async function visit(section: string, tabs: string[] = []) {
	const rail = within(screen.getByRole('navigation', { name: 'Sections' }));
	const button = rail.getByRole('button', { name: section });
	await fireEvent.click(button);
	await settle();
	expect(button).toHaveAttribute('aria-current', 'page');
	for (const name of tabs) {
		await fireEvent.click(screen.getByRole('tab', { name }));
		await settle();
		expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
	}
}

it('visits all seven sections and fifteen sub-tabs without requesting any changes', async () => {
	await visit('Applications', ['Running', 'Installed', 'Startup', 'Services']);
	await visit('Disk usage');
	await visit('Cleaner', ['System & Trash', 'Dev Environments', 'Leftovers', 'Large Files', 'Packages', 'Configs']);
	await visit('Updates', ['Apt', 'Dnf', 'Pacman', 'Snap', 'Flatpak']);
	await visit('Ports');
	await visit('Docker');
	await visit('Home');
	expect(invoke.mock.calls.map(([cmd]) => cmd).filter((cmd) => !(cmd in answers))).toEqual([]);
	for (const command of Object.keys(answers).filter((name) => name.startsWith('scan_'))) {
		expect(calls(command), command).toBe(1);
	}
	expect(screen.queryByRole('dialog')).toBeNull();
}, 15000);

it('stops process polling off screen and resumes it on return', async () => {
	await visit('Applications');
	expect(calls('list_applications')).toBe(1);
	await visit('Home');
	await vi.advanceTimersByTimeAsync(15_000);
	expect(calls('list_applications')).toBe(1);
	expect(calls('process_metrics')).toBe(1);
	await visit('Applications');
	await vi.advanceTimersByTimeAsync(5_000);
	expect(calls('list_applications')).toBeGreaterThan(1);
	await visit('Applications', ['Installed']);
	const before = calls('list_applications');
	await vi.advanceTimersByTimeAsync(15_000);
	expect(calls('list_applications')).toBe(before);
});
