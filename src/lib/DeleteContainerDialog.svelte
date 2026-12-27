<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import type { Container } from './types';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';

	/**
	 * The confirmation before a single container is removed.
	 *
	 * Deleting is gated on the container already being stopped — `ContainerRow`'s Delete button
	 * is disabled otherwise — so this dialog never offers a force option the way stopping a
	 * running process might. There is nothing left to interrupt: only the question of what
	 * disappears with the container itself.
	 */
	interface Props {
		container: Container;
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { container, onCancel, onConfirm }: Props = $props();

	const published = $derived(container.ports.filter((port) => port.host_port !== null).length);
</script>

<ConfirmDialogShell title={t('Delete {name}?', { name: container.name })} {onCancel}>
	<p class="dialog-warning">
		{t('Its writable layer — everything the container itself wrote, not to a mounted volume — is deleted with it. This cannot be undone.')}
	</p>
	<p class="dialog-note">
		{t('Image:')} <span class="dialog-mono">{container.image}</span>
	</p>
	{#if published > 0}
		<p class="dialog-note">
			{tn(published, 'The port it published frees up once it is gone.', 'The {n} ports it published free up once it is gone.')}
		</p>
	{/if}
	<p class="dialog-note">
		{t('A volume this container wrote to is not touched — volumes are removed separately, from the cleanup tab, once nothing refers to them any more.')}
	</p>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		<button type="button" class="btn btn-destructive" onclick={onConfirm}>{t('Delete')}</button>
	{/snippet}
</ConfirmDialogShell>
