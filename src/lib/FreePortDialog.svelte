<script lang="ts">
	import type { PortRelease } from './types';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';

	/**
	 * The confirmation step for the one destructive action in the Ports tab.
	 *
	 * "Free port" is a friendly name for terminating a process, and this dialog says so in
	 * those words. The port is a consequence; the process is what actually happens.
	 */
	interface Props {
		release: PortRelease;
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { release, onCancel, onConfirm }: Props = $props();

	/** `local` is `ADDRESS:PORT` (Rust's `SocketAddr`); an IPv6 address has colons of its own. */
	const port = $derived(release.socket.local.slice(release.socket.local.lastIndexOf(':') + 1));
</script>

<ConfirmDialogShell title="Quit {release.holder.comm} to free port {port}?" {onCancel}>
	<p class="dialog-note">
		This asks <strong>{release.holder.comm}</strong> (pid {release.holder.pid}) to quit. The
		port is released because the process ends, not instead of it.
	</p>

	<p class="dialog-warning">Unsaved work in that process will be lost. This cannot be undone.</p>

	<ul class="dialog-list">
		<li><span class="dialog-name">Socket</span><span class="dialog-mono">{release.socket.local}</span></li>
		<li><span class="dialog-name">Protocol</span><span class="dialog-mono">{release.socket.protocol.toUpperCase()}</span></li>
		<li>
			<span class="dialog-name">Process</span>
			<span class="dialog-mono">{release.holder.comm} ({release.holder.pid})</span>
		</li>
	</ul>

	{#if release.socket.holders.length > 1}
		<p class="dialog-note">
			{release.socket.holders.length} processes share this socket, so the port stays open until
			the others end too. Only the one named above will be signalled.
		</p>
	{/if}

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>Cancel</button>
		<button type="button" class="btn btn-destructive" onclick={onConfirm}>Quit</button>
	{/snippet}
</ConfirmDialogShell>
