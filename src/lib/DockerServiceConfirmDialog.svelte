<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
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

<ConfirmDialogShell title={t('Stop Docker?')} {onCancel}>
	<p class="dialog-warning">
		{#if runningCount > 0}
			{tn(
				runningCount,
				'The 1 container running now will stop with it.',
				'All {n} containers running now will stop with them.'
			)}
			{t('Nothing is removed — starting Docker again brings back what was running, unless it was started with')}
			<code>--rm</code>.
		{:else}
			{t('Nothing is running right now, so nothing stops with it.')}
		{/if}
	</p>

	<p class="dialog-note">
		{t('Runs')} <code>systemctl stop docker.service</code> {t('as root, through the CLeanux helper. You will be asked to authenticate.')}
	</p>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		<button type="button" class="btn btn-destructive" onclick={onConfirm}>{t('Stop Docker')}</button>
	{/snippet}
</ConfirmDialogShell>
