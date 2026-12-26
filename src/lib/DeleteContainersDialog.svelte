<script lang="ts">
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
	title="Delete {containers.length === 1 ? 'this container' : `${containers.length} containers`}?"
	{onCancel}
>
	<p class="dialog-warning">
		{containers.length === 1 ? 'Its' : 'Their'} writable layer — everything each container itself
		wrote, not to a mounted volume — is deleted with {containers.length === 1 ? 'it' : 'them'}.
		This cannot be undone.
	</p>

	<ul class="dialog-list">
		{#each keyed(containers, (container) => container.id) as { key, item: container } (key)}
			<li>
				<span class="dialog-name" title={container.image}>{container.name}</span>
				<span class="dialog-figure">{container.status}</span>
			</li>
		{/each}
	</ul>

	<p class="dialog-note">
		A volume {containers.length === 1 ? 'this container' : 'these containers'} wrote to is not
		touched — volumes are removed separately, from the cleanup tab, once nothing refers to them
		any more.
	</p>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>Cancel</button>
		<button type="button" class="btn btn-destructive" onclick={onConfirm}>Delete</button>
	{/snippet}
</ConfirmDialogShell>
