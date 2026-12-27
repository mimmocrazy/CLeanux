<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import { invoke } from '@tauri-apps/api/core';
	import Plug from '@lucide/svelte/icons/plug';
	import EmptyState from './EmptyState.svelte';
	import { onMount } from 'svelte';
	import FreePortDialog from './FreePortDialog.svelte';
	import IdentifyBanner from './IdentifyBanner.svelte';
	import ProgressBar from './ProgressBar.svelte';
	import Skeleton from './Skeleton.svelte';
	import SocketList from './SocketList.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { portsScan } from './stores/scans.svelte';
	import { toasts } from './toasts.svelte';
	import type { Holder, Identification, PortRelease, Socket, SocketScan } from './types';

	/**
	 * The "Ports" tab: what is listening on this machine, and who is holding it open.
	 *
	 * **This tab scans on mount, once per session.** Reading `/proc/net` is effectively
	 * instant, so making the user press a button to see what is listening would be ceremony
	 * for nothing. The result lives in `portsScan` rather than in this component, so leaving
	 * the tab and coming back re-renders from memory and issues no IPC — see
	 * `stores/scans.svelte.ts` for why the component is the wrong place to keep it.
	 *
	 * Scanning is entirely unprivileged and raises no prompt. The two things that do — naming
	 * another user's process, and terminating one — are separate, explicit and confirmed.
	 *
	 * Phase 61D: the shell owns the controls. The search is in the page's filter bar and Refresh is
	 * the header's icon button, which calls `rescan()` here; the counts are the sentence under the
	 * header's title. Phase 64: open connections are the list's last group instead of a switch.
	 */
	interface Props {
		/** Narrows the list by port, program, address or owner. */
		search?: string;
	}

	const { search = '' }: Props = $props();

	const scan = $derived(portsScan.result);
	const loading = $derived(portsScan.pending);
	let identifying = $state(false);
	let outcome = $state<{ requested: number; named: number; truncated: boolean } | null>(null);
	let pending = $state<PortRelease | null>(null);

	export async function rescan() {
		const token = portsScan.begin();
		portsScan.pending = true;
		outcome = null;
		try {
			portsScan.set(await invoke<SocketScan>('scan_sockets'), token);
		} catch (cause) {
			if (portsScan.current(token)) toasts.error(tb(cause));
		} finally {
			if (portsScan.current(token)) portsScan.pending = false;
		}
	}

	// Only the first visit of the session costs anything: after that the store already holds
	// the answer, and a revisit renders it without asking the backend again.
	onMount(() => {
		if (portsScan.result === null && !loading) {
			rescan();
		}
	});

	/**
	 * Asks the helper to name the holders this user was not allowed to read.
	 *
	 * The inode list comes from the scan the user is looking at — the backend derived it, so
	 * the request can never be widened here — and the result is merged into the rows already
	 * on screen rather than triggering a re-scan, which would discard what the prompt was
	 * answered for.
	 */
	async function identify() {
		const original = scan;
		if (!original || original.unattributed_inodes.length === 0) return;
		identifying = true;
		try {
			const result = await invoke<Identification>('identify_sockets', {
				inodes: original.unattributed_inodes
			});
			// A later scan can reuse an inode for a different socket.
			if (portsScan.result === original) merge(result);
		} catch (cause) {
			if (portsScan.result === original) toasts.error(tb(cause));
		} finally {
			identifying = false;
		}
	}

	/** Fills in holders the helper named, leaving every other row exactly as it was. */
	function merge(result: Identification) {
		if (!scan) return;

		const byInode = new Map<number, Holder[]>();
		for (const holder of result.holders) {
			const holders = byInode.get(holder.inode) ?? [];
			// The helper reads only comm, pid and start_time (see IdentifiedHolder) — never exe
			// or cmdline, so there is nothing to fill in here and no guess to make instead.
			holders.push({
				pid: holder.pid,
				comm: holder.comm,
				start_time: holder.start_time,
				exe: null,
				cmdline: []
			});
			byInode.set(holder.inode, holders);
		}

		const sockets = scan.sockets.map((socket) => {
			const found = byInode.get(socket.inode);
			return found ? { ...socket, holders: [...socket.holders, ...found] } : socket;
		});

		const unattributed = sockets.filter((socket) => socket.holders.length === 0);
		// Inode 0 is a real kernel value (no fd owner — commonly a TIME_WAIT row), not a socket
		// an elevated lookup could ever resolve. It stays counted in `unattributed` above — "no
		// holder" is still true of it — but never goes back into the list a second "Identify"
		// click would send to the helper. Mirrors the exclusion in cleanux-net's
		// unattributed_inodes() (Phase 37).
		const identifiable = unattributed.filter((socket) => socket.inode !== 0);

		portsScan.set({
			...scan,
			sockets,
			summary: {
				...scan.summary,
				unattributed: unattributed.length,
				unattributed_other_user: unattributed.filter((s) => s.uid !== scan.current_uid).length
			},
			unattributed_inodes: [...new Set(identifiable.map((socket) => socket.inode))].sort(
				(a, b) => a - b
			)
		});

		// Counted from the inodes the helper actually resolved, not from the difference between
		// two summaries: a socket released between the scan and the check must show up as one
		// that could not be named, not as arithmetic noise.
		outcome = { requested: result.requested, named: byInode.size, truncated: result.truncated };
	}

	function requestFree(socket: Socket, holder: Holder) {
		pending = { socket, holder };
	}

	/** Terminates exactly the process the user reviewed, then re-scans so the list cannot lie. */
	async function confirmFree() {
		const release = pending;
		pending = null;
		if (!release) return;

		try {
			const message = await invoke<string>('terminate_process', {
				pid: release.holder.pid,
				startTime: release.holder.start_time,
				ownerUid: release.socket.uid,
				force: false
			});
			// The re-scan clears the status line, so the outcome is written after it — the
			// list must be re-read before the user is told the port was freed, or the message
			// would sit above a list that still shows the socket.
			await rescan();
			toasts.success(message);
		} catch (cause) {
			toasts.error(tb(cause));
		}
	}
</script>

<div class="ports">
	<!-- The placeholder stands in only when there is nothing to stand in for. A refresh over an
	     existing list keeps the list on screen: these sockets were read a moment ago and the
	     header's Refresh already spins, so blanking the view would cost the user their place
	     for no honesty gained. -->
	{#if scan === null && loading}
		<ProgressBar label={t('Scanning sockets')} caption={t('Reading /proc/net…')} />
		<Skeleton rows={6} />
	{:else if scan === null}
		<EmptyState
			icon={Plug}
			title={t('No sockets read yet')}
			description={t('Listing what is listening needs no authentication — nothing is opened, changed or contacted. Scan to see which ports are in use and which process holds each one.')}
		/>
	{:else}
		{#if scan.tables_unavailable.length > 0}
			<StatusCallout
				title={t('{names} could not be read.', { names: scan.tables_unavailable.join(', ') })}
				message={scan.tables_unavailable.length === 1
					? t('Any socket in it is missing from this list. On a machine without IPv6 that is normal.')
					: t('Any socket in them is missing from this list. On a machine without IPv6 that is normal.')}
			/>
		{/if}

		<IdentifyBanner
			summary={scan.summary}
			identifiableCount={scan.unattributed_inodes.length}
			{identifying}
			{outcome}
			onIdentify={identify}
		/>

		<SocketList
			sockets={scan.sockets}
			currentUid={scan.current_uid}
			{search}
			onRequestFree={requestFree}
		/>
	{/if}
</div>

{#if pending}
	<FreePortDialog release={pending} onCancel={() => (pending = null)} onConfirm={confirmFree} />
{/if}

<style>
	.ports {
		container: ports / inline-size;
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
	}
</style>
