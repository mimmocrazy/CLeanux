<script lang="ts">
	import LiveApp from './LiveApp.svelte';
	import CleanupConfirmDialog from '../../lib/CleanupConfirmDialog.svelte';
	import TerminateDialog from '../../lib/TerminateDialog.svelte';
	import UpdateConfirmDialog from '../../lib/UpdateConfirmDialog.svelte';
	import PurgeConfirmDialog from '../../lib/PurgeConfirmDialog.svelte';
	import FreePortDialog from '../../lib/FreePortDialog.svelte';
	import RamCacheConfirmDialog from '../../lib/RamCacheConfirmDialog.svelte';
	import WelcomeModal from '../../lib/WelcomeModal.svelte';
	import type { CleanupGroup } from '../../lib/cleanerItems';
	import type { AppGroup, GroupedProcess, PortRelease, ResidualPackage } from '../../lib/types';

	/**
	 * Phase 61E: one confirm dialog over a real screen, for the visual loop — `?page=comp-dialogs-<which>`.
	 * The Cleaner preview is the longest list (it has to scroll inside the dialog), Terminate carries
	 * the Force box, and the apt upgrade is the most text.
	 */
	let { which }: { which: string } = $props();

	const MB = 1024 * 1024;
	const noop = () => {};
	const HOME = '/home/me';

	const cache = ['thumbnails', 'fontconfig', 'mesa_shader_cache', 'pip', 'yarn', 'go-build', 'electron', 'spotify', 'chromium', 'gstreamer-1.0', 'babl', 'gegl-0.4'];
	const GROUPS: CleanupGroup[] = [
		{
			category: 'cache',
			items: cache.map((name, i) => ({
				name,
				path: `${HOME}/.cache/${name}`,
				size_bytes: (12 - i) * 37 * MB,
				original_path: null,
				deleted_at: null
			}))
		},
		{
			category: 'large_files',
			items: [
				{ folder: 'download', name: 'ubuntu-26.04-desktop-amd64.iso', path: `${HOME}/Downloads/ubuntu-26.04-desktop-amd64.iso`, size_bytes: 6100 * MB, modified_unix: null }
			]
		},
		{
			category: 'apt_archives',
			items: [
				{ name: 'linux-firmware_20260911_all.deb', path: '/var/cache/apt/archives/linux-firmware_20260911_all.deb', size_bytes: 480 * MB, original_path: null, deleted_at: null }
			]
		}
	];

	function proc(pid: number, label: string, kb: number): GroupedProcess {
		return { pid, ppid: 1, label, uid: 1000, start_time: pid, memory_kilobytes: kb, memory_exact: true, exe: '/usr/lib/firefox/firefox', cpu_percent: 2, threads: 40 };
	}
	const PROCS = [proc(4120, 'firefox', 612_000), proc(4188, 'Web Content', 241_000), proc(4190, 'Web Content', 198_000), proc(4231, 'Isolated Web Co', 88_000)];
	const GROUP: AppGroup = {
		key: 'firefox', name: 'Firefox', icon: null, icon_data_uri: null, origin: { kind: 'snap', name: 'firefox' },
		signal: 'cgroup_snap', processes: PROCS, memory_kilobytes: 1_139_000, memory_exact: true, is_system: false,
		cpu_percent: 6, started_ticks: 100, threads: 160
	};

	const RELEASE: PortRelease = {
		socket: { protocol: 'tcp', local: '127.0.0.1:5173', remote: null, state: 'listen', uid: 1000, user: 'me', inode: 1, holders: [], registered_service: null, dev_service: 'Vite' },
		holder: { pid: 51230, comm: 'node', start_time: 9, exe: '/usr/bin/node', cmdline: ['node', 'node_modules/.bin/vite'] }
	};

	const RESIDUAL: ResidualPackage[] = [
		{
			name: 'apache2', architecture: 'amd64', selector: 'apache2:amd64', version: '2.4.62-1ubuntu1', summary: 'Apache HTTP Server',
			conffiles: [
				{ path: '/etc/apache2/apache2.conf', state: 'locally_modified', size_bytes: 7224 },
				{ path: '/etc/apache2/ports.conf', state: 'unmodified', size_bytes: 320 },
				{ path: '/etc/apache2/sites-available/000-default.conf', state: 'unmodified', size_bytes: 1332 }
			],
			info_files: ['/var/lib/dpkg/info/apache2.postrm'], bytes_on_disk: 9800
		},
		{
			name: 'cups-browsed', architecture: 'amd64', selector: 'cups-browsed:amd64', version: '2.0.0-0ubuntu10', summary: 'OpenPrinting cups-browsed',
			conffiles: [{ path: '/etc/cups/cups-browsed.conf', state: 'unmodified', size_bytes: 41000 }],
			info_files: [], bytes_on_disk: 41000
		}
	];
</script>

<LiveApp />

{#if which === 'cleanup'}
	<CleanupConfirmDialog groups={GROUPS} onCancel={noop} onConfirm={noop} />
{:else if which === 'terminate'}
	<TerminateDialog group={GROUP} targets={PROCS} currentUid={1000} onCancel={noop} onConfirm={noop} />
{:else if which === 'update'}
	<UpdateConfirmDialog
		change={{
			kind: 'apt_selected',
			names: ['firefox', 'libnss3', 'thunderbird'],
			simulation: {
				install: ['firefox', 'libnss3', 'thunderbird', 'libnspr4', 'libxul0'],
				remove: [], phased: ['libnss3'], held_back: [], upgraded: 3, newly_installed: 2, to_remove: 0, not_upgraded: 4, parsed: true
			},
			aheadOfRollout: ['libnss3'],
			needsAuthentication: true
		}}
		onCancel={noop}
		onConfirm={noop}
	/>
{:else if which === 'purge'}
	<PurgeConfirmDialog packages={RESIDUAL} onCancel={noop} onConfirm={noop} />
{:else if which === 'port'}
	<FreePortDialog release={RELEASE} onCancel={noop} onConfirm={noop} />
{:else if which === 'ram'}
	<RamCacheConfirmDialog reclaimableLabel="3.4 GB" onCancel={noop} onConfirm={noop} />
{:else if which === 'welcome'}
	<WelcomeModal onComplete={noop} />
{/if}
