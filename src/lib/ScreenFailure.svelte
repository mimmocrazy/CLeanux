<script lang="ts">
	import { t } from './i18n/index.svelte';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import EmptyState from './EmptyState.svelte';

	/**
	 * Phase 70 — what a screen that could not be drawn leaves in its place.
	 *
	 * Without it Svelte abandons the change of screen where it broke, and the previous screen stays
	 * under the new title: the worst thing an app about to delete something can show.
	 */
	interface Props {
		/** The section, as the rail calls it. */
		section: string;
		error: unknown;
		onRetry: () => void;
	}

	const { section, error, onRetry }: Props = $props();

	const detail = $derived((error instanceof Error ? error.message : String(error)).split('\n')[0]);
</script>

<div role="alert">
	<EmptyState
		title={t('{section} could not be shown', { section })}
		description={t('Something on this screen went wrong while it was being drawn. Nothing was changed on your computer. The other sections still work. Reason: {detail}', { detail })}
		icon={TriangleAlert}
	>
		{#snippet action()}
			<button type="button" class="btn btn-secondary" onclick={onRetry}>{t('Try again')}</button>
		{/snippet}
	</EmptyState>
</div>
