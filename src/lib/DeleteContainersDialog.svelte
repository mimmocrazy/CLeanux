<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import type { Container } from './types';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import { keyed } from './keyed';

	/**
	 * The confirmation before several containers are removed at once — `DeleteContainerDialog`'s
	 * plural sibling, Phase 59.
	 *
	 * Every target here already passed the same `deletable` guard the per-row Delete button
	 * enforces (only stopped/exited/dead containers reach the selection at all), so there is no
	 * force option to offer, same as the single-container dialog this one mirrors.
	 */
	interface Props {
		containers: Container[];
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { containers, onCancel, onConfirm }: Props = $props();
</script>

<ConfirmDialogShell
	title={tn(containers.length, 'Delete this container?', 'Delete {n} containers?')}
	{onCancel}
>
	<p class="dialog-warning">
		{containers.length === 1
			? t('Its writable layer — everything each container itself wrote, not to a mounted volume — is deleted with it. This cannot be undone.')
			: t('Their writable layer — everything each container itself wrote, not to a mounted volume — is deleted with them. This cannot be undone.')}
	</p>

	<ul class="dialog-list">
		{#each keyed(containers, (container) => container.id) as { key, item: container } (key)}
			<li>
				<span class="dialog-name" title={container.image}>{container.name}</span>
				<span class="dialog-figure">{tb(container.status)}</span>
			</li>
		{/each}
	</ul>

	<p class="dialog-note">
		{containers.length === 1
			? t('A volume this container wrote to is not touched — volumes are removed separately, from the cleanup tab, once nothing refers to them any more.')
			: t('A volume these containers wrote to is not touched — volumes are removed separately, from the cleanup tab, once nothing refers to them any more.')}
	</p>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		<button type="button" class="btn btn-destructive" onclick={onConfirm}>{t('Delete')}</button>
	{/snippet}
</ConfirmDialogShell>
