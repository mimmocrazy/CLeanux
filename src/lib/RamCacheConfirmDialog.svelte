<script lang="ts">
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';

	/**
	 * The confirmation step before the Home dashboard's "RAM Page Cache" card actually changes
	 * anything — the one card in the Smart Action Hub that acts rather than only reports.
	 *
	 * Modelled on `StartupConfirmDialog`, not `CleanupConfirmDialog`: this is privileged and
	 * reversible, not destructive. The kernel refills whatever it evicts on the next read that
	 * needs it, so a plain primary button is honest here — the hold-to-confirm gesture is this
	 * project's signal for data that does not come back, and this is not that.
	 */
	interface Props {
		reclaimableLabel: string;
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { reclaimableLabel, onCancel, onConfirm }: Props = $props();
</script>

<ConfirmDialogShell
	title="Clear the RAM page cache?"
	summary="~{reclaimableLabel} currently cached"
	{onCancel}
>
	<p class="dialog-note effect">
		Linux keeps recently read files in RAM so it does not have to read them from disk again.
		Clearing it does not free that data for good — the kernel simply evicts what is not in use
		and rebuilds the cache automatically as you keep working. Nothing is deleted from disk.
	</p>

	<p class="dialog-note">
		Runs <code>sync</code>, then writes <code>1</code> to
		<code>/proc/sys/vm/drop_caches</code> as root — page cache only, never dentries or inodes.
	</p>

	<p class="dialog-note">This changes kernel memory state, so you will be asked to authenticate.</p>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>Cancel</button>
		<button type="button" class="btn btn-primary" onclick={onConfirm}>Clear cache</button>
	{/snippet}
</ConfirmDialogShell>

<style>
	/* What happens comes first and reads in ink; how it is done follows, muted. */
	.effect {
		color: var(--color-ink);
	}
</style>
