import { register } from '../mockCore';
import { SYS_ICONS } from '../sysIcons';
import type { AppGroup, BrewCleanupItem, BrewDetails, BrewKind, CleanupItem, DiskEntry, DiskLevel, InstalledApp, ProcessListing } from '../../lib/types';
import { appHistory } from '../../lib/stores/appHistory.svelte';
import { after, BLUEFIN, quit, registerDocker, registerPorts, registerUpdates } from './liveFixtures';

/**
 * Phase 64: one invented machine for the whole app, so every screen of `?page=live-app` agrees
 * with every other: the folders add up to the disk, and what the Cleaner lists is what Home shows.
 *
 * Figures move with the clock through smooth functions, so motion can be judged with live data.
 */

const KB = 1024;
const MB = 1000 * KB;
const GB = 1000 * MB;
const HOME = '/home/sam';

const wave = (s: number, t: number) =>
	0.5 + 0.22 * Math.sin(t * 0.31 + s) + 0.17 * Math.sin(t * 0.83 + s * 2.3) + 0.11 * Math.sin(t * 1.9 + s * 4.1);
const seconds = () => performance.now() / 1000;

/* ── The disk ── */

type Node = [name: string, size: number | Node[]];

const sizeOf = (size: number | Node[]): number =>
	typeof size === 'number' ? size * GB : size.reduce((sum, [, kid]) => sum + sizeOf(kid), 0);

const TREE: Node[] = [
	['home', [
		['sam', [
			['Videos', [['Holiday 2025', 18.4], ['Screen recordings', 12.9], ['Family archive.mkv', 6.1], ['Drone', 3.8]]],
			['Projects', [['site', 9.2], ['notes-app', 6.4], ['renders', 5.1], ['old', 2.1]]],
			['.local', [['share', 13.1], ['lib', 1.4], ['bin', 0.3]]],
			['Pictures', [['2025', 7.2], ['2024', 4.9], ['Wallpapers', 2.5]]],
			['Documents', [['Scans', 5.2], ['Books', 2.7], ['Work', 1.2]]],
			['Downloads', [['ubuntu-26.04-desktop-amd64.iso', 6.2], ['fonts.zip', 0.9], ['Invoices', 0.4]]],
			['.cache', [['uv', 2.1], ['mozilla', 1.0], ['puppeteer', 0.67], ['thumbnails', 0.41], ['pip', 0.18], ['fontconfig', 0.15]]],
			['.var', [['app', 3.7]]],
			['.npm', [['_cacache', 0.29]]],
		]],
	]],
	['usr', [['lib', 14.6], ['share', 8.3], ['bin', 1.9], ['src', 1.1]]],
	['var', [['lib', [['docker', 21.7], ['flatpak', 14.9], ['snapd', 7.2]]], ['cache', [['apt', 0.9]]], ['log', 1.6]]],
	['opt', [['google', 0.4], ['resolve', 5.6]]],
	['boot', 0.4],
	['etc', 0.02],
];

/** What the last scan measured. As in the app, it does not change when something is deleted. */
let measured: Node[] = structuredClone(TREE);

const REST = `${HOME}/.local/share/rest`;
/** Deletes from the disk itself: the file, or its share of the closest folder that has a size. */
function take(path: string, bytes: number): void {
	const parts = path.split('/').filter(Boolean);
	let kids = TREE;
	for (const [i, part] of parts.entries()) {
		const at = kids.findIndex(([name]) => name === part);
		if (at === -1) break;
		const node = kids[at];
		if (i === parts.length - 1) {
			kids.splice(at, 1);
			return;
		}
		if (typeof node[1] === 'number') {
			node[1] = Math.max(0, node[1] - bytes / GB);
			return;
		}
		kids = node[1];
	}
	// Not in the tree by name: small things counted in with the rest of the home folder.
	if (path !== REST) take(REST, bytes);
}


function find(path: string): Node | null {
	let node: Node = ['/', measured];
	for (const part of path.split('/').filter(Boolean)) {
		const next: Node | undefined = typeof node[1] === 'number' ? undefined : node[1].find(([name]) => name === part);
		if (!next) return null;
		node = next;
	}
	return node;
}

function entry([name, size]: Node, path: string): DiskEntry {
	const bytes = sizeOf(size);
	const file = typeof size === 'number' && /\.\w{2,4}$/.test(name);
	return {
		name,
		path,
		kind: file ? 'file' : 'directory',
		disk_bytes: bytes,
		apparent_bytes: bytes,
		entry_count: file ? 1 : Math.round(bytes / (3 * MB)) + 2,
		unreadable: false,
		hard_linked: false,
		excluded_from_total: false,
		child_count: file ? 0 : typeof size === 'number' ? 6 : size.length,
		// As `lock_on` in `disk.rs` answers: only what is inside the home folder can go.
		locked: path.startsWith(`${HOME}/`) ? null : 'outside_home',
	};
}

function level(path: string): DiskLevel {
	const node = find(path) ?? ['/', measured];
	const base = path === '/' ? '' : path;
	// A folder the tree gives only a size for is split the way real folders are: a few big, many small.
	const kids: Node[] =
		typeof node[1] === 'number'
			? [0.38, 0.24, 0.16, 0.11, 0.07, 0.04].map((share, i) => [`part-${i + 1}`, (node[1] as number) * share] as Node)
			: node[1];
	const children = kids
		.map((kid) => entry(kid, `${base}/${kid[0]}`))
		.sort((a, b) => b.disk_bytes - a.disk_bytes);
	const parts = path.split('/').filter(Boolean);
	const breadcrumb = [entry(['/', measured], '/')];
	parts.forEach((_, i) => {
		const at = `/${parts.slice(0, i + 1).join('/')}`;
		breadcrumb.push(entry(find(at) ?? [parts[i], 0], at));
	});
	return { entry: breadcrumb[breadcrumb.length - 1], children, breadcrumb };
}

function registerStorage(): void {
	const total = 467.3 * GB;
	register('list_filesystems', () => {
		const used = sizeOf(TREE);
		return [
		{ mount_point: '/', source: '/dev/nvme0n1p2', fs_type: 'ext4', medium_label: 'NVMe SSD', capacity: { total_bytes: total, used_bytes: used, available_bytes: total - used } },
		{ mount_point: '/boot/efi', source: '/dev/nvme0n1p1', fs_type: 'vfat', medium_label: 'NVMe SSD', capacity: { total_bytes: 1.1 * GB, available_bytes: 1.04 * GB, used_bytes: 0.06 * GB } },
		];
	});
	const scanOf = (root: string) => ({
		summary: {
			root,
			disk_bytes: sizeOf(find(root)?.[1] ?? 0),
			apparent_bytes: sizeOf(find(root)?.[1] ?? 0),
			entries_seen: 1_284_310,
			unreadable_count: 3,
			unreadable_examples: ['/var/lib/private'],
			hard_links_deduplicated: 214,
			crossed_mounts_skipped: ['/boot/efi'],
			cancelled: false,
		},
		level: level(root),
		complete: true,
	});
	// `&scan=none` shows the app before Disk usage has ever been scanned.
	const scanned = new URLSearchParams(window.location.search).get('scan') !== 'none';
	register('last_disk_scan', () => (scanned ? scanOf('/') : null));
	register('scan_disk', (args) => {
		measured = structuredClone(TREE);
		return scanOf(String(args?.root ?? '/'));
	});
	register('disk_scan_progress', () => [812_000, 88 * GB]);
	register('cancel_disk_scan', () => null);
	register('disk_children', (args) => level(String(args?.path ?? '/')));
	register('delete_disk_items', (args) => {
		for (const path of (args?.paths as string[]) ?? []) take(path, sizeOf(find(path)?.[1] ?? 0));
		return 'Deleted.';
	});
}

/* ── What can be freed ── */

const item = (name: string, path: string, gb: number, deleted: string | null = null): CleanupItem => ({
	name,
	path,
	size_bytes: gb * GB,
	original_path: deleted ? `${HOME}/Documents/${name}` : null,
	deleted_at: deleted,
});

let cleanup = {
	cache: [
		item('uv', `${HOME}/.cache/uv`, 2.1),
		item('mozilla', `${HOME}/.cache/mozilla`, 1.0),
		item('puppeteer', `${HOME}/.cache/puppeteer`, 0.67),
		item('thumbnails', `${HOME}/.cache/thumbnails`, 0.41),
		item('pip', `${HOME}/.cache/pip`, 0.18),
		item('fontconfig', `${HOME}/.cache/fontconfig`, 0.15),
		item('gstreamer-1.0', `${HOME}/.cache/gstreamer-1.0`, 0.012),
		item('evince', `${HOME}/.cache/evince`, 0.004),
	],
	trash: [
		item('Screencast.webm', `${HOME}/.local/share/Trash/files/Screencast.webm`, 0.62, '2026-12-10T10:14:00'),
		item('old-backup.tar.zst', `${HOME}/.local/share/Trash/files/old-backup.tar.zst`, 0.38, '2026-12-01T18:40:00'),
		item('render-04.png', `${HOME}/.local/share/Trash/files/render-04.png`, 0.2, '2026-11-24T09:02:00'),
	],
	apt_archives: [
		item('linux-firmware_20250901.deb', '/var/cache/apt/archives/linux-firmware_20250901.deb', 0.52),
		item('libreoffice-core_25.8.deb', '/var/cache/apt/archives/libreoffice-core_25.8.deb', 0.38),
	],
};

function registerCleaner(): void {
	register('scan_cleanup', () => cleanup);
	register('delete_cleanup_items', (args) => {
		const gone = new Set((args?.paths as string[]) ?? []);
		const keep = <T extends { path: string }>(items: T[]) => items.filter(({ path }) => !gone.has(path));
		let freed = 0;
		for (const { path, size_bytes } of [cleanup, devCaches, leftovers, { largeFiles }].flatMap((report) => Object.values(report).flat())) {
			if (!gone.has(path)) continue;
			take(path, size_bytes);
			freed += Math.round(size_bytes);
		}
		devCaches = { rust: keep(devCaches.rust), node: keep(devCaches.node), python: keep(devCaches.python) };
		leftovers = { snap: keep(leftovers.snap), flatpak: keep(leftovers.flatpak) };
		largeFiles = keep(largeFiles);
		cleanup = { cache: keep(cleanup.cache), trash: keep(cleanup.trash), apt_archives: keep(cleanup.apt_archives) };
		return `Deleted ${gone.size} item(s), freeing ${freed} bytes`;
	});
	const dev = (ecosystem: string, name: string, path: string, gb: number, scope = 'project') => ({
		ecosystem, scope, name, path: `${HOME}/${path}`, size_bytes: gb * GB, modified_unix: Date.now() / 1000 - 86_400 * 40,
	});
	let devCaches = {
		rust: [dev('rust', 'notes-app', 'Projects/notes-app/target', 4.8), dev('rust', 'registry', '.cargo/registry', 0.9, 'global')],
		node: [dev('node', 'site', 'Projects/site/node_modules', 1.2), dev('node', 'renders', 'Projects/renders/node_modules', 0.34)],
		python: [dev('python', 'old', 'Projects/old/.venv', 0.8)],
	};
	register('scan_dev_caches', () => devCaches);
	const brewed = (kind: BrewCleanupItem['kind'], path: string, mb: number, files_inside: number | null = null): BrewCleanupItem => ({
		kind, path, files_inside, size_bytes: mb * MB,
	});
	const cellar = '/home/linuxbrew/.linuxbrew/Cellar';
	const cache = `${HOME}/.cache/Homebrew`;
	let brewLeftovers = [
		brewed('oldVersion', `${cellar}/gh/2.82.1`, 57), brewed('oldVersion', `${cellar}/node@24/24.11.1`, 95),
		brewed('download', `${cache}/downloads/llvm--21.1.7.bottle.tar.gz`, 482), brewed('download', `${cache}/downloads/node@24--24.11.1.bottle.tar.gz`, 24),
		brewed('log', `${HOME}/.cache/Homebrew/Logs/pnpm`, 0.2, 3), brewed('brokenLink', '/home/linuxbrew/.linuxbrew/bin/oldtool', 0),
	];
	register('scan_brew_cleanup', () => ({ items: brewLeftovers }));
	register('clean_brew', () => after(1200, () => {
		const freed_bytes = brewLeftovers.reduce((sum, { size_bytes }) => sum + (size_bytes ?? 0), 0);
		brewLeftovers = [];
		return { freed_bytes, left: [], problem: null };
	}));
	const left = (source: string, name: string, path: string, gb: number) => ({
		source, name, path: `${HOME}/${path}`, size_bytes: gb * GB, modified_unix: Date.now() / 1000 - 86_400 * 210,
	});
	let leftovers = {
		snap: [left('snap', 'spotify', 'snap/spotify', 0.74)],
		flatpak: [left('flatpak', 'org.gimp.GIMP', '.var/app/org.gimp.GIMP', 0.21)],
	};
	register('scan_leftover_app_data', () => leftovers);
	register('unread_app_sources', () => []);
	const large = (folder: string, name: string, gb: number, days: number) => ({
		folder, name, path: `${HOME}/${folder[0].toUpperCase()}${folder.slice(1)}/${name}`, size_bytes: gb * GB, modified_unix: Date.now() / 1000 - 86_400 * days,
	});
	let largeFiles = [
		large('videos', 'Family archive.mkv', 6.1, 420),
		{ ...large('download', 'ubuntu-26.04-desktop-amd64.iso', 6.2, 60), path: `${HOME}/Downloads/ubuntu-26.04-desktop-amd64.iso` },
		large('videos', 'Interview raw.mov', 3.4, 95),
		large('documents', 'Archive 2019.zip', 1.2, 900),
	];
	register('scan_large_files', () => largeFiles);
	let residual = [
		{
			name: 'cups-browsed', architecture: 'amd64', selector: 'cups-browsed:amd64', version: '2.1.1', summary: 'OpenPrinting browsing daemon',
			conffiles: [{ path: '/etc/cups/cups-browsed.conf', state: 'locally_modified', size_bytes: 28_000 }], info_files: [], bytes_on_disk: 31_000,
		},
		{
			name: 'vsftpd', architecture: 'amd64', selector: 'vsftpd:amd64', version: '3.0.5', summary: 'Lightweight FTP server',
			conffiles: [{ path: '/etc/vsftpd.conf', state: 'unmodified', size_bytes: 5_900 }], info_files: [], bytes_on_disk: 9_200,
		},
	];
	register('scan_residual_configs', () => residual);
	register('purge_residual_configs', (args) => after(700, () => {
		const chosen = (args?.selectors as string[]) ?? [];
		residual = residual.filter(({ selector }) => !chosen.includes(selector));
		return `Purged ${chosen.length} package(s): ${chosen.join(', ')}`;
	}));
	const snap = (name: string, revision: string, version: string, mb: number, is_active = false) => ({
		name, revision, selector: `${name}_${revision}`, version, channel: 'latest/stable', size_bytes: mb * MB, is_active,
	});
	let revisions = [
		snap('firefox', '8601', '152.0-2', 281),
		snap('gnome-46-2404', '145', '0+git', 634),
		snap('snap-store', '1270', '0+git', 11.9),
	];
	register('scan_snap_revisions', () => ({ revisions, total_bytes: revisions.reduce((sum, { size_bytes }) => sum + size_bytes, 0) }));
	register('remove_snap_revisions', (args) => after(800, () => {
		const chosen = (args?.selectors as string[]) ?? [];
		for (const { selector, name, size_bytes } of revisions) if (chosen.includes(selector)) take(`/var/lib/snapd/${name}`, size_bytes);
		revisions = revisions.filter(({ selector }) => !chosen.includes(selector));
		return `Removed ${chosen.length} snap revision(s): ${chosen.join(', ')}`;
	}));
	register('scan_flatpak_unused', () => ({
		user: [{ id: 'org.freedesktop.Platform.GL.default', branch: '23.08', installation: 'user', size_bytes: 512 * MB }],
		system: [{ id: 'org.gnome.Platform', branch: '46', installation: 'system', size_bytes: 981 * MB }],
	}));
}

/* ── Running, installed, startup ── */

const RUNNING: [name: string, icon: string, origin: AppGroup['origin'], mb: number, cpu: number, io: number, n: number, system?: boolean][] = [
	['Firefox', 'firefox', { kind: 'snap', name: 'firefox' }, 1933, 7.6, 2.5 * MB, 13],
	['Obsidian', 'obsidian', { kind: 'flatpak', app_id: 'md.obsidian.Obsidian' }, 742, 3.1, 19 * KB, 6],
	['Signal', 'signal', { kind: 'flatpak', app_id: 'org.signal.Signal' }, 511, 1.9, 0, 5],
	['Visual Studio Code', 'vscode', { kind: 'snap', name: 'code' }, 468, 5.2, 604 * KB, 11],
	['Discord', 'discord', { kind: 'deb' }, 431, 2.4, 0, 8],
	['Settings', 'settings', { kind: 'deb' }, 188, 0.6, 0, 1],
	['Files', 'files', { kind: 'deb' }, 165, 0.9, 0, 1],
	['Terminal', 'terminal', { kind: 'deb' }, 126, 4.2, 279 * KB, 7],
	['gnome-shell', '', { kind: 'deb' }, 402, 2.8, 0, 2, true],
	['pipewire', '', { kind: 'deb' }, 38, 0.7, 0, 3, true],
];

const appsAt = (now: number): ProcessListing => {
	const at = (s: number, base: number) => base * (0.25 + 1.5 * wave(s, now * 0.7));
	return {
		groups: RUNNING.map(([name, icon, origin, mb, cpu, , all, system], i): AppGroup | null => {
			const pids = Array.from({ length: all }, (_, p) => 4000 + i * 100 + p).filter((pid) => !quit.has(pid));
			const n = pids.length;
			if (n === 0) return null;
			const share = n / all;
			const load = at(i * 1.7, cpu) * share;
			const memory = Math.round(mb * 1000 * share * (0.94 + 0.12 * wave(i * 2.1, now * 0.2)));
			return {
				key: name.toLowerCase(), name, icon, icon_data_uri: SYS_ICONS[icon] ?? null, origin, signal: 'cgroup_app',
				processes: pids.map((pid, p) => ({
					pid, ppid: 1, label: p === 0 ? name.toLowerCase() : `${name.toLowerCase()} worker ${p}`, uid: system && i % 2 ? 0 : 1000,
					start_time: 90_000 + i * 700, memory_kilobytes: Math.round(memory / n), memory_exact: true, exe: `/usr/bin/${name.toLowerCase()}`, cpu_percent: load / n, threads: 12,
				})),
				memory_kilobytes: memory, memory_exact: true, is_system: system ?? false, cpu_percent: load, started_ticks: 90_000 + i * 40_000, threads: n * 12,
			};
		}).filter((group) => group !== null),
		current_uid: 1000, has_inexact_memory: false, has_cpu_baseline: true,
		boot_time_epoch: Math.floor(Date.now() / 1000) - 4 * 3600, ticks_per_second: 100,
		system: {
			memory_total_kilobytes: MEMORY_KB, memory_available_kilobytes: MEMORY_KB * 0.4, swap_total_kilobytes: 0, swap_used_kilobytes: 0,
			memory_cached_kilobytes: MEMORY_KB * 0.2, memory_free_kilobytes: MEMORY_KB * 0.1, core_count: 8,
		} as never,
	};
};

/** Two minutes of readings already taken, so the stream can be looked at without waiting for it. */
export function seedStream(): void {
	for (let ago = 60; ago > 0; ago--) appHistory.add(appsAt(seconds() - ago * 2), Date.now() - ago * 2000);
}

function registerApps(): void {
	const at = (s: number, base: number) => base * (0.25 + 1.5 * wave(s, seconds() * 0.7));
	register('list_applications', () => appsAt(seconds()));
	register('process_metrics', () => ({
		io: Object.fromEntries(RUNNING.map(([, , , , , io], i) => [4000 + i * 100, { read_bytes_per_second: at(i, io * 0.7), write_bytes_per_second: at(i + 4, io * 0.3), interval_seconds: 2 }])),
		fds: Object.fromEntries(RUNNING.map((_, i) => [4000 + i * 100, 40 + i * 13])),
		has_io_baseline: true, processes_total: 58, processes_measured: 58,
	}));
	register('terminate_process', (args) => {
		quit.add(Number(args?.pid));
		return args?.force ? `Force quit process ${args?.pid}` : `Asked process ${args?.pid} to quit`;
	});
	const app = (name: string, source: InstalledApp['source'], identifier: string, version: string, mb: number, icon = ''): InstalledApp => ({
		id: `${source}:${identifier}`, name, source, identifier, architecture: source === 'apt' ? 'amd64' : null, version, size_bytes: mb * MB,
		icon_data_uri: SYS_ICONS[icon] ?? null, installation: source === 'flatpak' ? 'user' : null, manually_installed: true, shares_package_with: [],
	});
	let installed = [
		app('Discord', 'apt', 'discord', '0.0.108', 312, 'discord'), app('Files', 'apt', 'nautilus', '50.1', 9.8, 'files'),
		app('Firefox', 'snap', 'firefox', '153.0-1', 283, 'firefox'), app('Obsidian', 'flatpak', 'md.obsidian.Obsidian', '1.9.14', 421, 'obsidian'),
		app('Settings', 'apt', 'gnome-control-center', '50.1', 21, 'settings'), app('Signal', 'flatpak', 'org.signal.Signal', '7.71.0', 498, 'signal'),
		app('Terminal', 'apt', 'ptyxis', '50.0', 3.2, 'terminal'), app('Visual Studio Code', 'snap', 'code', '1.107.0', 361, 'vscode'),
		app('Blender', 'snap', 'blender', '5.0.1', 1240, 'blender'), app('Claude', 'apt', 'claude-desktop', '1.9.0', 388, 'claude'),
		app('LibreOffice Writer', 'apt', 'libreoffice-writer', '26.2', 96, 'writer'), app('LibreOffice Calc', 'apt', 'libreoffice-calc', '26.2', 82, 'calc'),
		app('LibreOffice Impress', 'apt', 'libreoffice-impress', '26.2', 41, 'impress'), app('LibreOffice Draw', 'apt', 'libreoffice-draw', '26.2', 28, 'draw'),
		app('Wireshark', 'apt', 'wireshark', '4.6.2', 58, 'wireshark'), app('Remmina', 'apt', 'remmina', '1.4.41', 17, 'remmina'),
		app('Virtual Machine Manager', 'apt', 'virt-manager', '5.1.0', 12, 'virt'), app('btop++', 'apt', 'btop', '1.4.5', 2.1, 'btop'),
		app('Spotify', 'snap', 'spotify', '1.2.78', 214), app('Zed', 'flatpak', 'dev.zed.Zed', '0.218.4', 262),
		app('Inkscape', 'flatpak', 'org.inkscape.Inkscape', '1.4.3', 334), app('Image Viewer', 'apt', 'loupe', '50.0', 7.4),
		app('Disks', 'apt', 'gnome-disk-utility', '50.0', 5.6), app('Calculator', 'apt', 'gnome-calculator', '50.0', 4.1),
		app('Characters', 'apt', 'gnome-characters', '50.0', 1.8), { ...app('Steam', 'apt', 'steam-launcher', '1.0.0.85', 0), size_bytes: null },
	];
	const brew = (kind: BrewKind, name: string, version: string, mb: number, description: string, more: Partial<BrewDetails> = {}): InstalledApp => ({
		...app(name, 'brew', name, version, mb),
		id: `brew:${kind}:${name}`,
		brew: { kind, description, versions: [version], needed_by: [], pinned: false, own: false, ...more },
	});
	if (BLUEFIN) {
		installed = [
			...installed.filter(({ source }) => source === 'flatpak'),
			brew('formula', 'bat', '0.26.1', 6.4, 'Clone of cat(1) with syntax highlighting and Git integration'),
			brew('formula', 'fzf', '0.67.0', 4.8, 'Command-line fuzzy finder written in Go'),
			brew('formula', 'gh', '2.83.2', 58, 'GitHub command-line tool', { versions: ['2.82.1', '2.83.2'] }),
			brew('formula', 'node@24', '24.12.0', 96, 'Open-source, cross-platform JavaScript runtime environment', { needed_by: ['pnpm', 'yarn'] }),
			brew('formula', 'pnpm', '10.26.1', 14, 'Fast, disk space efficient package manager'),
			brew('formula', 'starship', '1.24.1', 9.7, 'Cross-shell prompt for astronauts', { pinned: true }),
			brew('formula', 'zoxide', '0.9.8', 1.6, 'Shell extension to navigate your filesystem faster'),
			brew('cask', 'mimmocrazy/tap/cleanux', '1.3.0', 92, 'See and clean up what fills your computer', { own: true }),
			brew('cask', 'font-jetbrains-mono', '2.304', 11, 'JetBrains Mono'),
		].sort((a, b) => a.name.localeCompare(b.name));
	}
	register('scan_installed_apps', () => installed.filter(({ source }) => source !== 'brew'));
	register('scan_brew_apps', () => installed.filter(({ source }) => source === 'brew'));
	register('uninstall_brew_package', (args) => after(1100, () => {
		installed = installed.filter(({ identifier }) => identifier !== args?.name);
		return `Uninstalled ${args?.name}`;
	}));
	for (const [command, key] of [['uninstall_apt_package', 'selector'], ['uninstall_snap', 'name'], ['uninstall_flatpak_user', 'appId'], ['uninstall_flatpak_system', 'appId']])
		register(command, (args) => after(1100, () => {
			installed = installed.filter(({ identifier }) => identifier !== args?.[key]);
			return `Uninstalled ${args?.[key]}`;
		}));
	register('preview_uninstall', (args) => ({ packages: [String(args?.identifier ?? 'package')], blocked: null }));
	const unit = (id: string, description: string, ms: number | null, scope = 'user', state = 'enabled', isProtected = false) => ({
		id, description, scope, state, active: true, fragment_path: `/usr/lib/systemd/${scope}/${id}`, activation_ms: ms, triggered_by: [], required_by: [], protected: isProtected,
	});
	const auto = (id: string, name: string, exec: string, icon: string, source = 'user', hidden = false) => ({
		id, name, exec, icon, icon_data_uri: SYS_ICONS[icon] ?? null, source, hidden, no_display: false, only_show_in: [], not_show_in: [],
	});
	register('startup_available', () => true);
	let startup = {
		autostart: [auto('signal.desktop', 'Signal', 'signal-desktop --start-in-tray', 'signal'), auto('discord.desktop', 'Discord', 'discord --minimized', 'discord', 'user', true)],
		user_units: [unit('pipewire.service', 'PipeWire Multimedia Service', 41), unit('tracker-miner-fs.service', 'File indexer', 318)],
		system_units: [
			unit('NetworkManager.service', 'Network Manager', 512, 'system', 'enabled', true), unit('docker.service', 'Docker Application Container Engine', 1840, 'system'),
			unit('cups.service', 'CUPS Scheduler', 96, 'system'), unit('bluetooth.service', 'Bluetooth service', 71, 'system'),
		],
		desktop: 'GNOME',
	};
	register('scan_startup', () => startup);
	register('set_autostart_enabled', (args) => {
		startup = { ...startup, autostart: startup.autostart.map((item) => (item.id === args?.id ? { ...item, hidden: args?.enabled !== true } : item)) };
		return `${args?.enabled ? 'Enabled' : 'Disabled'} ${args?.id}`;
	});
	for (const [command, list] of [['set_user_unit', 'user_units'], ['set_system_unit', 'system_units']] as const)
		register(command, (args) => after(500, () => {
			startup = { ...startup, [list]: startup[list].map((item) => (item.id === args?.id ? { ...item, state: args?.enabled ? 'enabled' : 'disabled' } : item)) };
			return `${args?.enabled ? 'Enabled' : 'Disabled'} ${args?.id}`;
		}));
}

/* ── Home's live figures ── */

const MEMORY_KB = 15.1 * 1000 * 1000;

function vitals() {
	const t = seconds();
	const cpu = 100 * (0.05 + 0.3 * wave(1, t) * wave(5, t * 0.4));
	const used = 0.58 + 0.07 * wave(2, t * 0.25);
	const net = Math.pow(wave(3, t * 0.7), 3);
	return {
		summary: {
			memory_total_kilobytes: MEMORY_KB, memory_available_kilobytes: Math.round(MEMORY_KB * (1 - used)), memory_cached_kilobytes: 3.9 * 1000 * 1000,
			memory_free_kilobytes: 1.1 * 1000 * 1000, swap_total_kilobytes: 8 * 1000 * 1000, swap_used_kilobytes: 0.4 * 1000 * 1000,
			load_average: [1.42, 1.18, 0.96], core_count: 14, nr_threads: 2514,
		},
		cpu_overall_percent: cpu,
		cpu_per_core_percent: Array.from({ length: 14 }, (_, i) => Math.min(100, cpu * 2.6 * wave(i * 1.9, t * 1.3))),
		temperature: { label: 'x86_pkg_temp', celsius: Math.round(44 + 10 * wave(4, t * 0.3)), ceiling_millicelsius: null },
		temperatures: [],
		network: { down_bytes_per_second: 9 * MB * net, up_bytes_per_second: 1.6 * MB * Math.pow(wave(7, t * 0.6), 2), interval_seconds: 2 },
		disk_io: { read_bytes_per_second: 60 * MB * Math.pow(wave(6, t * 0.5), 4), write_bytes_per_second: 24 * MB * Math.pow(wave(8, t * 0.8), 3), interval_seconds: 2 },
		cpu_frequency_ghz: 1.9, cpu_model_name: 'Intel Core Ultra 7 155U',
		task_summary: { process_count: 508, top_by_memory: { name: 'firefox', memory_kilobytes: 1_933_000 } },
		network_interface: { name: 'wlp0s20f3', kind: 'wifi' }, has_baseline: true,
	};
}

/** A minute of readings before the page opened, on the same curves the live ones follow. */
export function seedHistory(store: {
	cpuHistory: number[]; memHistory: (number | null)[]; netDownHistory: (number | null)[]; netUpHistory: (number | null)[];
	diskReadHistory: (number | null)[]; diskWriteHistory: (number | null)[];
	networkDownTotal: number; networkUpTotal: number; networkDownPeak: number;
}): void {
	const at = Array.from({ length: 31 }, (_, i) => (i - 31) * 2);
	store.cpuHistory = at.map((t) => 100 * (0.05 + 0.3 * wave(1, t) * wave(5, t * 0.4)));
	store.memHistory = at.map((t) => 100 * (0.58 + 0.07 * wave(2, t * 0.25)));
	store.netDownHistory = at.map((t) => 9 * MB * Math.pow(wave(3, t * 0.7), 3));
	store.netUpHistory = at.map((t) => 1.6 * MB * Math.pow(wave(7, t * 0.6), 2));
	store.diskReadHistory = at.map((t) => 60 * MB * Math.pow(wave(6, t * 0.5), 4));
	store.diskWriteHistory = at.map((t) => 24 * MB * Math.pow(wave(8, t * 0.8), 3));
	store.networkDownTotal = 184 * MB;
	store.networkUpTotal = 31 * MB;
	store.networkDownPeak = 6.8 * MB;
}

export function registerApp(): void {
	registerDocker();
	registerPorts();
	registerUpdates();
	registerStorage();
	registerCleaner();
	registerApps();
	register('system_vitals', vitals);
	register('package_managers_available', () =>
		BLUEFIN
			? { flatpak: true, snap: false, dnf: false, pacman: false, dpkg: false, system_image: true, brew: true }
			: { flatpak: true, snap: true, dnf: false, pacman: false, dpkg: true, brew: false }
	);
	register('detect_distro', () => ({ family: 'Debian' }));
	register('save_preferences', () => null);
	register('open_link', () => true);
	register('load_preferences', () => ({
		refresh_seconds: new URLSearchParams(location.search).get('every') === '0' ? 0 : 2, sort_column: 'memory', sort_descending: true, show_system: false, system_overrides: {}, onboarding_completed: true, ui_scale: 1,
		vitals_poll_ms: 2000, big_files_min_size_bytes: GB, window_width: 1440, window_height: 900, window_maximized: false,
	}));
}
