<script lang="ts">
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';

	/**
	 * The confirmation step before stopping `docker.service` (Phase 37).
	 *
	 * Starting the daemon has no dialog of its own — the polkit prompt it triggers is the
	 * confirmation step, the same as every other single-step privileged toggle in this app. Stopping
	 * it is different: it stops every running container along with it, a real consequence the
	 * "preview first" principle applies to, so it gets a dialog that says so plainly before the
	 * button reaches the helper.
	 */
	interface Props {
		/** How many containers are running right now, to say what actually stops. */
		runningCount: number;
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { runningCount, onCancel, onConfirm }: Props = $props();
</script>

<ConfirmDialogShell title="Stop Docker?" {onCancel}>
	<p class="dialog-warning">
		{#if runningCount > 0}
			{runningCount === 1
				? 'The 1 container running now will stop with it.'
				: `All ${runningCount} containers running now will stop with them.`} Nothing is removed —
			starting Docker again brings back what was running, unless it was started with
			<code>--rm</code>.
		{:else}
			Nothing is running right now, so nothing stops with it.
		{/if}
	</p>

	<p class="dialog-note">
		Runs <code>systemctl stop docker.service</code> as root, through the CLeanux helper. You will
		be asked to authenticate.
	</p>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>Cancel</button>
		<button type="button" class="btn btn-destructive" onclick={onConfirm}>Stop Docker</button>
	{/snippet}
</ConfirmDialogShell>
