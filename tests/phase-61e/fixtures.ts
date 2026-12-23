/**
 * Phase 61E — one fixture per confirm dialog, and per variant where the title or the verb
 * changes with the input. Plain data, no filesystem: every path is under a fixture prefix and is
 * only ever rendered, never touched.
 */
import type { Component } from 'svelte';
import { vi } from 'vitest';
import CleanupConfirmDialog from '../../src/lib/CleanupConfirmDialog.svelte';
import DeleteContainerDialog from '../../src/lib/DeleteContainerDialog.svelte';
import DeleteContainersDialog from '../../src/lib/DeleteContainersDialog.svelte';
import DiskDeleteConfirmDialog from '../../src/lib/DiskDeleteConfirmDialog.svelte';
import DockerCleanupConfirmDialog from '../../src/lib/DockerCleanupConfirmDialog.svelte';
import DockerServiceConfirmDialog from '../../src/lib/DockerServiceConfirmDialog.svelte';
import FreePortDialog from '../../src/lib/FreePortDialog.svelte';
import PackageCleanupConfirmDialog from '../../src/lib/PackageCleanupConfirmDialog.svelte';
import PurgeConfirmDialog from '../../src/lib/PurgeConfirmDialog.svelte';
import RamCacheConfirmDialog from '../../src/lib/RamCacheConfirmDialog.svelte';
import StackActionDialog from '../../src/lib/StackActionDialog.svelte';
import StartupConfirmDialog from '../../src/lib/StartupConfirmDialog.svelte';
import TerminateDialog from '../../src/lib/TerminateDialog.svelte';
import UninstallConfirmDialog from '../../src/lib/UninstallConfirmDialog.svelte';
import UpdateConfirmDialog from '../../src/lib/UpdateConfirmDialog.svelte';
import type { CleanupGroup } from '../../src/lib/cleanerItems';
import type {
	AppGroup,
	Container,
	DiskEntry,
	GroupedProcess,
	InstalledApp,
	PortRelease,
	ResidualPackage,
	Simulation,
	StartupChange,
	UpdateChange
} from '../../src/lib/types';

const MB = 1024 * 1024;
const ROOT = '/tmp/cleanux-fixture';

export interface DialogCase {
	/** `File — variant`, used as the test name. */
	name: string;
	/** The component's source file, under `src/lib/`. */
	file: string;
	component: Component<Record<string, unknown>>;
	props: Record<string, unknown>;
}

function handlers() {
	return { onCancel: vi.fn(), onConfirm: vi.fn() };
}

function container(name: string): Container {
	return {
		id: `${name}-id`,
		name,
		image: 'nginx:1.27',
		state: 'exited',
		status: 'Exited (0) 2 hours ago',
		ports: [],
		project: null,
		service: null,
		created_epoch: 1_700_000_000
	};
}

function diskEntry(name: string): DiskEntry {
	return {
		name,
		path: `${ROOT}/home/${name}`,
		kind: 'directory',
		disk_bytes: 120 * MB,
		apparent_bytes: 120 * MB,
		entry_count: 40,
		unreadable: false,
		hard_linked: false,
		excluded_from_total: false,
		child_count: 40
	};
}

function process(pid: number, uid = 1000): GroupedProcess {
	return {
		pid,
		ppid: 1,
		label: 'firefox',
		uid,
		start_time: 1000 + pid,
		memory_kilobytes: 250_000,
		memory_exact: true,
		exe: '/usr/lib/firefox/firefox',
		cpu_percent: 1.5,
		threads: 30
	};
}

const PROCESSES = [process(4100), process(4101)];

const GROUP: AppGroup = {
	key: 'firefox',
	name: 'Firefox',
	icon: null,
	icon_data_uri: null,
	origin: { kind: 'deb' },
	signal: 'exe_path',
	processes: PROCESSES,
	memory_kilobytes: 500_000,
	memory_exact: true,
	is_system: false,
	cpu_percent: 3,
	started_ticks: 100,
	threads: 60
};

const RELEASE: PortRelease = {
	socket: {
		protocol: 'tcp',
		local: '127.0.0.1:8080',
		remote: null,
		state: 'listen',
		uid: 1000,
		user: 'me',
		inode: 4242,
		holders: [],
		registered_service: null,
		dev_service: null
	},
	holder: { pid: 5100, comm: 'node', start_time: 77, exe: '/usr/bin/node', cmdline: ['node', 'server.js'] }
};

const RESIDUAL: ResidualPackage = {
	name: 'old-tool',
	architecture: 'amd64',
	selector: 'old-tool:amd64',
	version: '1.2-3',
	summary: 'An old tool',
	conffiles: [{ path: '/etc/old-tool/config', state: 'unmodified', size_bytes: 512 }],
	info_files: ['/var/lib/dpkg/info/old-tool.postrm'],
	bytes_on_disk: 2048
};

const APP: InstalledApp = {
	id: 'apt:gnome-calculator',
	name: 'Calculator',
	source: 'apt',
	identifier: 'gnome-calculator',
	architecture: 'amd64',
	version: '1:45.0-1',
	size_bytes: 2_400_000,
	icon_data_uri: null,
	installation: null,
	manually_installed: true,
	shares_package_with: []
};

const SIMULATION: Simulation = {
	install: ['curl', 'libcurl4'],
	remove: [],
	phased: [],
	held_back: [],
	upgraded: 2,
	newly_installed: 0,
	to_remove: 0,
	not_upgraded: 0,
	parsed: true
};

function startup(enable: boolean): StartupChange {
	return {
		kind: 'user_unit',
		id: 'syncthing.service',
		label: 'Syncthing',
		enable,
		triggeredBy: [],
		requiredBy: [],
		active: true
	};
}

function update(kind: UpdateChange['kind']): UpdateChange {
	const apt = kind === 'apt_all' || kind === 'apt_selected';
	return {
		kind,
		names: kind.endsWith('_all') ? [] : ['curl'],
		simulation: apt ? SIMULATION : null,
		aheadOfRollout: [],
		needsAuthentication: kind !== 'flatpak_user'
	};
}

const GROUPS: CleanupGroup[] = [
	{
		category: 'cache',
		items: [{ name: 'thumbnails', path: `${ROOT}/cache/thumbnails`, size_bytes: MB, original_path: null, deleted_at: null }]
	},
	{
		category: 'large_files',
		items: [{ folder: 'download', name: 'movie.mkv', path: `${ROOT}/big/movie.mkv`, size_bytes: 900 * MB, modified_unix: null }]
	}
];

const CACHE_ONLY: CleanupGroup[] = [GROUPS[0]];

function c(name: string, file: string, component: unknown, props: Record<string, unknown>): DialogCase {
	return { name, file, component: component as unknown as Component<Record<string, unknown>>, props: { ...handlers(), ...props } };
}

export function dialogCases(): DialogCase[] {
	return [
		c('Cleanup — hold', 'CleanupConfirmDialog', CleanupConfirmDialog, { groups: GROUPS }),
		c('Cleanup — plain', 'CleanupConfirmDialog', CleanupConfirmDialog, { groups: CACHE_ONLY }),
		c('DeleteContainer', 'DeleteContainerDialog', DeleteContainerDialog, { container: container('web') }),
		c('DeleteContainers', 'DeleteContainersDialog', DeleteContainersDialog, {
			containers: [container('web'), container('db')]
		}),
		c('DiskDelete', 'DiskDeleteConfirmDialog', DiskDeleteConfirmDialog, {
			entries: [diskEntry('builds'), diskEntry('videos')]
		}),
		c('DockerCleanup — remove', 'DockerCleanupConfirmDialog', DockerCleanupConfirmDialog, {
			volumes: [{ name: 'pgdata', driver: 'local', mountpoint: '/var/lib/docker/volumes/pgdata', size_bytes: null }],
			images: [],
			buildCache: false
		}),
		c('DockerCleanup — build cache', 'DockerCleanupConfirmDialog', DockerCleanupConfirmDialog, {
			volumes: [],
			images: [],
			buildCache: true,
			buildCacheBytes: 300 * MB
		}),
		c('DockerService', 'DockerServiceConfirmDialog', DockerServiceConfirmDialog, { runningCount: 2 }),
		c('FreePort', 'FreePortDialog', FreePortDialog, { release: RELEASE }),
		c('PackageCleanup — snap', 'PackageCleanupConfirmDialog', PackageCleanupConfirmDialog, {
			revisions: [
				{
					name: 'code',
					revision: '170',
					selector: 'code:170',
					version: '1.92.1',
					channel: 'stable',
					size_bytes: 300 * MB,
					is_active: false
				}
			]
		}),
		c('PackageCleanup — flatpak', 'PackageCleanupConfirmDialog', PackageCleanupConfirmDialog, {
			refs: [{ id: 'org.gnome.Platform', branch: '44', installation: 'user', size_bytes: null }],
			installation: 'user'
		}),
		c('Purge', 'PurgeConfirmDialog', PurgeConfirmDialog, { packages: [RESIDUAL] }),
		c('RamCache', 'RamCacheConfirmDialog', RamCacheConfirmDialog, { reclaimableLabel: '2.1 GB' }),
		...(['start', 'stop', 'restart'] as const).map((action) =>
			c(`StackAction — ${action}`, 'StackActionDialog', StackActionDialog, {
				members: { project: 'shop', names: ['web', 'db'], affected: 2 },
				action
			})
		),
		c('Startup — enable', 'StartupConfirmDialog', StartupConfirmDialog, { change: startup(true) }),
		c('Startup — disable', 'StartupConfirmDialog', StartupConfirmDialog, { change: startup(false) }),
		c('Terminate — one', 'TerminateDialog', TerminateDialog, {
			group: GROUP,
			targets: [PROCESSES[0]],
			currentUid: 1000
		}),
		c('Terminate — group', 'TerminateDialog', TerminateDialog, {
			group: GROUP,
			targets: PROCESSES,
			currentUid: 1000
		}),
		c('Terminate — force', 'TerminateDialog', TerminateDialog, {
			group: GROUP,
			targets: PROCESSES,
			currentUid: 1000,
			initialForce: true
		}),
		c('Uninstall', 'UninstallConfirmDialog', UninstallConfirmDialog, {
			app: APP,
			removal: { status: 'ready', plan: { packages: [APP.identifier], blocked: null } }
		}),
		...(
			[
				'apt_all',
				'apt_selected',
				'snaps',
				'flatpak_user',
				'flatpak_system',
				'dnf_all',
				'dnf_selected',
				'pacman_all'
			] as const
		).map((kind) => c(`Update — ${kind}`, 'UpdateConfirmDialog', UpdateConfirmDialog, { change: update(kind) }))
	];
}

/** The 15 dialog files built on `ConfirmDialogShell`. */
export const DIALOG_FILES = [
	'CleanupConfirmDialog',
	'DeleteContainerDialog',
	'DeleteContainersDialog',
	'DiskDeleteConfirmDialog',
	'DockerCleanupConfirmDialog',
	'DockerServiceConfirmDialog',
	'FreePortDialog',
	'PackageCleanupConfirmDialog',
	'PurgeConfirmDialog',
	'RamCacheConfirmDialog',
	'StackActionDialog',
	'StartupConfirmDialog',
	'TerminateDialog',
	'UninstallConfirmDialog',
	'UpdateConfirmDialog'
];

/**
 * The verb a title or a button opens with. "Hold to" is the gesture, not the verb, and
 * "Permanently" qualifies it; "Force quit" is one verb in two words.
 */
export function verbOf(text: string): string {
	const bare = text
		.trim()
		.replace(/^hold to\s+/i, '')
		.replace(/^permanently\s+/i, '');
	return (bare.match(/^(force quit|\S+)/i)?.[1] ?? '').toLowerCase();
}
