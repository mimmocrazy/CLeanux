<script lang="ts">
	import { t, locale } from './i18n/index.svelte';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';

	/**
	 * When the figures on a screen were read, and the way to read them again. One control, the
	 * same on every screen: `PageHeader` draws it, and Home, which draws its own heading, draws it
	 * beside its verb. An icon button, never a filled one: re-reading is not a screen's verb.
	 */
	interface Props {
		/** The screen's name: the button is "Refresh Cleaner". */
		title: string;
		updatedAt?: Date | null;
		refreshing?: boolean;
		onRefresh: () => void;
	}

	const { title, updatedAt = null, refreshing = false, onRefresh }: Props = $props();

	const updatedLabel = $derived(
		updatedAt ? updatedAt.toLocaleTimeString(locale.tag, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : null
	);
</script>

{#if updatedLabel}
	<span class="updated">{t('updated')} <time datetime={updatedAt?.toISOString()}>{updatedLabel}</time></span>
{/if}
<button
	type="button"
	class="btn btn-icon btn-ghost refresh"
	class:spinning={refreshing}
	aria-label={t('Refresh {name}', { name: title })}
	aria-busy={refreshing}
	disabled={refreshing}
	onclick={onRefresh}
>
	<RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />
</button>

<style>
	.updated {
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		color: var(--color-ink-faint);
		white-space: nowrap;
	}

	.refresh.spinning :global(svg) {
		animation: spin calc(4 * var(--motion-slow)) linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.refresh.spinning :global(svg) {
			animation: none;
		}
	}
</style>
