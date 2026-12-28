/**
 * Phase 61D: what the real Docker, Disk, Updates and Ports views are fed inside the gallery.
 *
 * These are the states this machine cannot produce on demand — a running Docker daemon with
 * Compose stacks, a finished disk scan, phased updates, a socket nobody could attribute — so the
 * screenshot loop sees the screens as a user with that machine would.
 */
import { register } from '../mockCore';
import { emit } from '../mockEvent';
import type { BrewUpdate, SystemImage, UpgradePlan } from '../../lib/types';

const GB = 1_000_000_000;
const MB = 1_000_000;
const NOW = Math.floor(Date.now() / 1000);
const SYSTEM = new URLSearchParams(location.search).get('system');
export const BLUEFIN = SYSTEM !== null;

function container(
	id: string,
	name: string,
	image: string,
	project: string | null,
	state: 'running' | 'exited',
	ports: { container_port: number; host_port: number | null }[] = [],
	ageDays = 3,
) {
	return {
		id: id.padEnd(16, '0'),
		name,
		image,
		state,
		status: state === 'running' ? 'Up 3 hours' : 'Exited (0) 2 days ago',
		ports: ports.map((p) => ({ ...p, host_ip: p.host_port === null ? null : '0.0.0.0', protocol: 'tcp' })),
		project,
		service: project ? name.replace(`${project}-`, '').replace(/-1$/, '') : null,
		created_epoch: NOW - ageDays * 86_400,
	};
}

type FakeContainer = ReturnType<typeof container>;

/** What a real machine takes to answer. Without it a button would never show its busy state. */
export const after = <T>(ms: number, value: () => T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value()), ms));

let containers = [
	container('a1', 'shop-web-1', 'nginx:1.27-alpine', 'shop', 'running', [{ container_port: 80, host_port: 8080 }]),
	container('a2', 'shop-api-1', 'ghcr.io/acme/shop-api:2.4.1', 'shop', 'running', [{ container_port: 3000, host_port: 3000 }]),
	container('a3', 'shop-db-1', 'postgres:16.4', 'shop', 'running', [{ container_port: 5432, host_port: null }]),
	container('b1', 'metrics-grafana-1', 'grafana/grafana:11.2.0', 'metrics', 'running', [{ container_port: 3000, host_port: 3001 }], 12),
	container('b2', 'metrics-prometheus-1', 'prom/prometheus:v2.54.1', 'metrics', 'exited', [], 12),
	container('c1', 'redis-scratch', 'redis:7.4', null, 'exited', [], 40),
];

const STATS: Record<string, [number, number]> = {
	a1: [0.4, 18 * MB],
	a2: [6.2, 212 * MB],
	a3: [1.8, 96 * MB],
	b1: [0.9, 141 * MB],
	b2: [1.1, 188 * MB],
	c1: [0.2, 9 * MB],
};

/** Said in a real service's own words, so the log drawer has something true to its image to show. */
const LOG_LINES: Record<string, string[]> = {
	web: ['172.18.0.1 "GET /products HTTP/1.1" 200 8214', '172.18.0.1 "GET /assets/app.js HTTP/1.1" 304 0', '172.18.0.1 "POST /cart HTTP/1.1" 201 96', '172.18.0.1 "GET /health HTTP/1.1" 200 2'],
	api: ['info: GET /v2/products 200 in 14 ms', 'info: cache hit products:page:1', 'info: POST /v2/cart 201 in 31 ms', 'warn: retrying payment provider, attempt 1 of 3', 'info: payment provider answered in 412 ms'],
	db: ['LOG:  checkpoint starting: time', 'LOG:  checkpoint complete: wrote 38 buffers (0.2%)', 'LOG:  automatic vacuum of table "shop.public.carts"'],
	grafana: ['logger=context level=info msg="Request Completed" path=/api/health status=200', 'logger=cleanup level=info msg="Completed cleanup jobs" duration=11ms'],
};

const SECRETS: Record<string, string> = { POSTGRES_PASSWORD: 'demo-only-not-a-secret', PAYMENT_API_KEY: 'demo_key_0000', GF_SECURITY_ADMIN_PASSWORD: 'demo-only' };

function environment(service: string | null) {
	const open = (key: string, value: string) => ({ key, value, masked: false, value_length: null });
	const hidden = (key: string) => ({ key, value: null, masked: true, value_length: SECRETS[key].length });
	const own = {
		api: [open('NODE_ENV', 'production'), open('PORT', '3000'), open('DATABASE_HOST', 'db'), hidden('PAYMENT_API_KEY')],
		db: [open('POSTGRES_USER', 'shop'), open('POSTGRES_DB', 'shop'), hidden('POSTGRES_PASSWORD')],
		grafana: [open('GF_SERVER_ROOT_URL', 'http://localhost:3001'), hidden('GF_SECURITY_ADMIN_PASSWORD')],
	}[service ?? ''] ?? [];
	const variables = [open('PATH', '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin'), open('TZ', 'Europe/Rome'), ...own];
	return { variables, masked: variables.filter(({ masked }) => masked).length, guessed: true };
}

const setState = (one: FakeContainer, running: boolean): FakeContainer => ({
	...one, state: running ? 'running' : 'exited', status: running ? 'Up 1 second' : 'Exited (0) 1 second ago',
});

let logTimer: ReturnType<typeof setInterval> | undefined;
let serviceActive = true;

function registerDockerActions(): void {
	const find = (id: unknown) => containers.find((one) => one.id === id);
	const members = (project: unknown) => containers.filter((one) => one.project === (project ?? null));
	const changes = (one: FakeContainer, action: unknown) => action === 'restart' || (one.state === 'running') !== (action === 'start');

	register('container_environment', (args) => after(260, () => environment(find(args?.id)?.service ?? null)));
	register('reveal_container_environment', (args) => after(200, () => SECRETS[String(args?.key)] ?? ''));
	register('follow_container_logs', (args) => {
		const id = String(args?.id);
		const lines = LOG_LINES[find(id)?.service ?? ''] ?? ['Ready to accept connections'];
		let next = 0;
		const say = (ago = 0) => {
			const text = lines[next % lines.length];
			emit('docker://log', { id, stream: text.startsWith('warn') ? 'stderr' : 'stdout', text: `${new Date(Date.now() - ago).toISOString()} ${text}` });
			next += 1;
		};
		clearInterval(logTimer);
		for (let i = 14; i > 0; i--) say(i * 1370);
		if (find(id)?.state === 'running') logTimer = setInterval(() => say(), 900);
		return null;
	});
	register('stop_container_stream', (args) => {
		if (args?.kind === 'logs') clearInterval(logTimer);
		return null;
	});
	register('preview_stack_action', (args) => {
		const all = members(args?.project);
		return { project: args?.project ?? null, names: all.map(({ name }) => name), affected: all.filter((one) => changes(one, args?.action)).length };
	});
	register('stack_action', (args) => after(900, () => {
		const touched = members(args?.project).filter((one) => changes(one, args?.action));
		containers = containers.map((one) => (touched.includes(one) ? setState(one, args?.action !== 'stop') : one));
		const verb = { start: 'Started', stop: 'Stopped', restart: 'Restarted' }[String(args?.action)] ?? 'Changed';
		return `${verb} ${touched.map(({ name }) => name).join(', ')}`;
	}));
	register('remove_container', (args) => after(500, () => {
		const gone = find(args?.id);
		containers = containers.filter((one) => one !== gone);
		return `Removed ${gone?.name ?? 'the container'}`;
	}));
	register('set_docker_service_active', (args) => after(900, () => {
		serviceActive = args?.active === true;
		return serviceActive ? 'Started docker.service' : 'Stopped docker.service';
	}));
	register('remove_docker_items', (args) => after(700, () => {
		const [volumes, images] = [args?.volumes, args?.images].map((list) => new Set((list as string[]) ?? []));
		const freed = [...reclaim.volumes.filter(({ name }) => volumes.has(name)).map((v) => v.size_bytes ?? 0), ...reclaim.images.filter(({ id }) => images.has(id)).map((i) => i.exclusive_bytes)];
		reclaim = { ...reclaim, volumes: reclaim.volumes.filter(({ name }) => !volumes.has(name)), images: reclaim.images.filter(({ id }) => !images.has(id)) };
		return `Removed ${freed.length} item(s), freeing ${freed.reduce((sum, bytes) => sum + bytes, 0)} bytes`;
	}));
	register('prune_docker_build_cache', () => after(700, () => {
		const freed = reclaim.build_cache.reclaimable_bytes;
		reclaim = { ...reclaim, build_cache: { ...reclaim.build_cache, reclaimable_bytes: 0 } };
		return `Removed 1 item(s), freeing ${freed} bytes`;
	}));
}

let reclaim = {
	volumes: [
		{ name: 'shop_pgdata_old', driver: 'local', mountpoint: '/var/lib/docker/volumes/shop_pgdata_old/_data', size_bytes: 1.4 * GB as number | null },
		{ name: '3f9c1e0b7d…', driver: 'local', mountpoint: '/var/lib/docker/volumes/3f9c1e0b7d/_data', size_bytes: null },
	],
	images: [
		{ id: 'sha256:9d1f', tags: ['node:18-bullseye'], size_bytes: 1.1 * GB, shared_bytes: 0.2 * GB, exclusive_bytes: 0.9 * GB, dangling: false, created_epoch: NOW - 200 * 86_400 },
		{ id: 'sha256:44ab', tags: [] as string[], size_bytes: 420 * MB, shared_bytes: 120 * MB, exclusive_bytes: 300 * MB, dangling: true, created_epoch: NOW - 30 * 86_400 },
	],
	build_cache: { entries: [], reclaimable_bytes: 2.3 * GB, in_use_bytes: 0.4 * GB },
};

/** One reading for every container that is running now. */
function sample(): void {
	for (const [key, [cpu, memory]] of Object.entries(STATS)) {
		if (containers.find((one) => one.id === key.padEnd(16, '0'))?.state !== 'running') continue;
		emit('docker://stats', {
			id: key.padEnd(16, '0'),
			cpu_percent: cpu,
			cpu_unmeasured: null,
			memory_bytes: memory,
			memory_limit_bytes: 16 * GB,
			memory_limit_is_host: true,
			memory_percent: (memory / (16 * GB)) * 100,
			online_cpus: 8,
		});
	}
}

export function registerDocker(): void {
	register('docker_status', () => ({
		availability: serviceActive ? 'ready' : 'not_running',
		socket: '/var/run/docker.sock',
		api_version: '1.47',
		supported: true,
		message: serviceActive ? null : 'Docker is installed but its daemon is not running.',
		fix_command: null,
	}));
	register('list_containers', () => ({
		stacks: ['shop', 'metrics', null]
			.map((project) => ({ project, containers: containers.filter((one) => one.project === project) }))
			.filter((stack) => stack.containers.length > 0),
		unreadable: 0,
	}));
	register('scan_docker_cleanup', () => ({ ...reclaim, sizes_unknown: reclaim.volumes.filter(({ size_bytes }) => size_bytes === null).length }));
	register('follow_container_stats', () => {
		setTimeout(sample, 120);
		return null;
	});
	registerDockerActions();
	// The view subscribes on mount; give it a moment, then deliver one sample per running row.
	setTimeout(sample, 400);
}

function apt(name: string, from: string, to: string, status: unknown, security = false, origin = 'resolute-updates') {
	return { name, architecture: 'amd64', from_version: from, to_version: to, origin, security, status };
}

let indexAge = 7200;
let waiting = {
	apt: [
		apt('curl', '8.5.0-1ubuntu1', '8.5.0-1ubuntu2', 'ready', true, 'resolute-security'),
		apt('libcurl4t64', '8.5.0-1ubuntu1', '8.5.0-1ubuntu2', 'ready', true, 'resolute-security'),
		apt('openssh-client', '1:9.6p1-3ubuntu13', '1:9.6p1-3ubuntu14', 'ready', true, 'resolute-security'),
		apt('firmware-sof-signed', '2025.01-1', '2025.01.1-1', 'ready'),
		apt('gnome-shell', '50.1-0ubuntu1', '50.2-0ubuntu1', { phased: { percent: 40 } }),
		apt('mutter-common', '50.1-0ubuntu1', '50.2-0ubuntu1', { phased: { percent: 40 } }),
		apt('software-properties-common', '0.99.49', '0.99.50', { phased: { percent: 10 } }),
		apt('linux-generic', '7.0.0.28', '7.0.0.29', 'held_back'),
	],
	snaps: [{ name: 'firefox', version: '153.0-1', revision: '8664', size: '270MB', publisher: 'mozilla**', notes: '-' }],
	flatpaks: [{ reference: 'com.obsproject.Studio', version: '32.3.0', branch: 'stable', installation: 'user' }],
};

/** `?system=ready|offered|current`: the same app on a machine whose system is one image. */
let image: SystemImage = {
	name: 'bluefin:stable', running: '45.20261214', busy: false, automatic: true,
	ready: SYSTEM === 'ready' ? '45.20261221' : null, offered: SYSTEM === 'offered' ? '45.20261221' : null,
};

let brewWaiting: BrewUpdate[] = [
	{ kind: 'formula', name: 'fzf', installed_versions: ['0.67.0'], new_version: '0.68.0', pinned: false },
	{ kind: 'formula', name: 'gh', installed_versions: ['2.82.1', '2.83.2'], new_version: '2.84.0', pinned: false },
	{ kind: 'formula', name: 'node@24', installed_versions: ['24.12.0'], new_version: '24.13.0', pinned: false },
	{ kind: 'formula', name: 'starship', installed_versions: ['1.24.1'], new_version: '1.24.2', pinned: true },
	{ kind: 'cask', name: 'font-jetbrains-mono', installed_versions: ['2.304'], new_version: '2.305', pinned: false },
	{ kind: 'cask', name: 'cleanux', installed_versions: ['1.3.0'], new_version: '1.3.1', pinned: false },
];

export function registerUpdates(): void {
	register('preview_brew_upgrade', (args) => after(500, (): UpgradePlan => {
		const names = args?.names as string[];
		const changes = brewWaiting.filter(({ name }) => names.includes(name)).map(({ name, installed_versions, new_version }) => ({
			name, from: installed_versions.at(-1) ?? null, to: new_version, download_bytes: name.length * 3.1 * MB,
		}));
		if (names.includes('node@24')) changes.push({ name: 'icu4c@78', from: '78.1', to: '78.2', download_bytes: 31 * MB });
		return { kind: args?.kind as UpgradePlan['kind'], requested: names, changes, from_source: [] };
	}));
	register('refresh_brew_index', () => after(1100, () => 'Homebrew’s index was refreshed.'));
	register('upgrade_brew', (args) => after(1600, () => {
		const done = (args?.plans as UpgradePlan[]).flatMap(({ requested }) => requested);
		brewWaiting = brewWaiting.filter(({ name }) => !done.includes(name));
		return 'Homebrew has finished updating.';
	}));
	register('updates_available', () => true);
	register('scan_updates', () => ({
		apt: BLUEFIN ? [] : waiting.apt,
		apt_available: !BLUEFIN,
		snaps: BLUEFIN ? [] : waiting.snaps,
		snap_available: !BLUEFIN,
		system: BLUEFIN ? image : null,
		system_available: BLUEFIN,
		snap_schedule: { timer: '00:00~24:00/4', last: 'today at 09:39', next: 'today at 16:41' },
		flatpaks: waiting.flatpaks,
		brew: BLUEFIN ? brewWaiting : [],
		brew_available: BLUEFIN,
		brew_error: null,
		flatpak_available: true,
		context: { index_age_seconds: indexAge, unattended_upgrades: true, reboot_required: false, reboot_required_by: [] },
	}));
	register('update_system_image', () => after(1600, () => {
		image = { ...image, ready: image.offered ?? image.ready, offered: null };
		return image.ready ? 'The new version is ready. Restart when you like to start using it.' : 'The system is already up to date.';
	}));
	const ready = (names?: unknown) =>
		waiting.apt.filter((one) => one.status === 'ready' && (!Array.isArray(names) || names.length === 0 || names.includes(one.name)));
	const installApt = (names?: unknown) => after(1400, () => {
		const done = ready(names);
		waiting = { ...waiting, apt: waiting.apt.filter((one) => !done.includes(one)) };
		return `Upgraded ${done.length} package(s): ${done.map(({ name }) => name).join(', ')}`;
	});
	register('preview_upgrade', (args) => after(450, () => {
		const install = ready(args?.names).map(({ name }) => name);
		return {
			install, remove: [],
			phased: waiting.apt.filter(({ status }) => typeof status === 'object').map(({ name }) => name),
			held_back: waiting.apt.filter(({ status }) => status === 'held_back').map(({ name }) => name),
			upgraded: install.length, newly_installed: 0, to_remove: 0, not_upgraded: waiting.apt.length - install.length, parsed: true,
		};
	}));
	register('refresh_apt_index', () => after(1100, () => {
		indexAge = 0;
		return 'The package index is up to date';
	}));
	register('upgrade_apt_all', () => installApt());
	register('upgrade_apt_selected', (args) => installApt(args?.names));
	register('refresh_snaps', () => after(1200, () => {
		waiting = { ...waiting, snaps: [] };
		return 'Refreshed 1 snap(s): firefox';
	}));
	for (const command of ['update_flatpak_user', 'update_flatpak_system'])
		register(command, () => after(1200, () => {
			waiting = { ...waiting, flatpaks: [] };
			return 'Updated com.obsproject.Studio';
		}));
	register('package_managers_available', () => ({ apt: true, snap: true, flatpak: true, dnf: false, pacman: false }));
}

function holder(pid: number, comm: string, cmdline: string[], exe: string | null = null) {
	return { pid, comm, start_time: 4500 + pid, exe, cmdline };
}

/** The processes the visitor has quit. Their sockets and their rows are gone from then on. */
export const quit = new Set<number>();

export function registerPorts(): void {
	// A machine in use, crowded where a real one is: discovery daemons, a VPN and dev servers.
	let inode = 60_000;
	const open = (protocol: string, local: string, holders: ReturnType<typeof holder>[], more: Record<string, unknown> = {}) => ({
		protocol, local, remote: null as string | null, state: protocol.startsWith('udp') ? 'close' : 'listen',
		uid: holders.length > 0 ? 1000 : 0, user: null as string | null, inode: (inode += 1), holders,
		registered_service: null as string | null, dev_service: null as string | null, ...more,
	});
	const vite = holder(21544, 'node', ['node', '/home/sam/Projects/site/node_modules/.bin/vite', '--host'], '/usr/bin/node');
	const astro = holder(21890, 'node', ['node', '/home/sam/Projects/blog/node_modules/.bin/astro', 'dev'], '/usr/bin/node');
	const serve = holder(22010, 'python3', ['python3', '-m', 'http.server', '8000'], '/usr/bin/python3.13');
	const discovery = holder(3120, 'python3', ['/usr/bin/python3', '/usr/bin/wsdd', '--no-host', '--discovery'], '/usr/bin/python3.13');
	const firefox = holder(1844, 'firefox', ['/usr/lib/firefox/firefox'], '/usr/lib/firefox/firefox');
	const discord = holder(2710, 'Discord', ['/usr/share/discord/Discord'], '/usr/share/discord/Discord');
	const assistants = [30_112, 30_480, 31_006, 31_377, 31_902].map((pid) => holder(pid, 'code', ['/usr/share/code/code', '--type=utility'], '/usr/share/code/code'));
	const everySocket = [
		open('tcp', '127.0.0.1:631', [], { inode: 161059, registered_service: 'ipp' }),
		open('tcp6', '[::1]:631', [], { inode: 161058, registered_service: 'ipp' }),
		open('tcp', '127.0.0.53:53', [], { inode: 15012, uid: 991, user: 'systemd-resolve', registered_service: 'domain' }),
		open('udp', '127.0.0.53:53', [], { inode: 15011, uid: 991, user: 'systemd-resolve', registered_service: 'domain' }),
		open('tcp', '0.0.0.0:22', [], { inode: 9001, registered_service: 'ssh' }),
		open('tcp6', '[::]:22', [], { inode: 9002, registered_service: 'ssh' }),
		open('tcp', '0.0.0.0:5173', [vite], { dev_service: 'Vite' }),
		open('tcp', '127.0.0.1:4321', [astro], { dev_service: 'Astro' }),
		open('tcp', '127.0.0.1:8000', [serve]),
		open('tcp', '127.0.0.1:6463', [discord]),
		open('tcp', '100.64.0.7:46410', []),
		...assistants.map((one, index) => open('tcp', `127.0.0.1:${34_113 + index * 1_871}`, [one])),
		...Array.from({ length: 14 }, (_, index) => [
			open('udp', '239.255.255.250:3702', [discovery]),
			open('udp', `192.168.1.101:${36_020 + index * 1_511}`, [discovery]),
			open('udp6', '[ff02::c]:3702', [discovery]),
		]).flat(),
		...Array.from({ length: 9 }, () => open('udp', '0.0.0.0:41641', [])),
		open('udp', '0.0.0.0:5353', [firefox], { registered_service: 'mdns' }),
		open('udp', '0.0.0.0:51820', [discord]),
		open('udp', '127.0.0.1:323', []),
		...[443, 443, 443, 443, 443].map((port, index) => open('tcp', `192.168.1.101:${49_586 + index * 7}`, [firefox], { remote: `34.216.184.${93 + index}:${port}`, state: 'established' })),
		...[0, 1].map((index) => open('tcp', `192.168.1.101:${50_112 + index}`, [discord], { remote: `162.159.135.${232 + index}:443`, state: 'established' })),
		open('tcp', '192.168.1.101:50300', [], { remote: '151.101.3.5:443', state: 'time_wait', inode: 0 }),
	];
	const unnamed = (sockets: typeof everySocket) => sockets.filter(({ holders }) => holders.length === 0);
	const answers: Record<number, [number, string]> = { 161059: [1120, 'cupsd'], 161058: [1120, 'cupsd'], 15012: [812, 'systemd-resolve'], 15011: [812, 'systemd-resolve'], 9001: [1204, 'sshd'], 9002: [1204, 'sshd'] };
	register('identify_sockets', (args) => after(500, () => {
		const inodes = (args?.inodes as number[]) ?? [];
		return {
			requested: inodes.length, truncated: false,
			holders: inodes.filter((inode) => answers[inode]).map((inode) => ({ inode, pid: answers[inode][0], comm: answers[inode][1], start_time: 900 })),
		};
	}));
	register('scan_sockets', () => {
		const sockets = everySocket.filter(({ holders }) => !holders.some(({ pid }) => quit.has(pid)));
		return {
			sockets,
			summary: { total: sockets.length, listening: sockets.filter(({ state }) => state === 'listen').length, unattributed: unnamed(sockets).length, unattributed_other_user: unnamed(sockets).length },
			current_uid: 1000,
			unattributed_inodes: unnamed(sockets).map(({ inode }) => inode).filter((inode) => inode > 0),
			tables_unavailable: [],
		};
	});
}
