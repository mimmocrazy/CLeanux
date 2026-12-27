<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { Plain } from './i18n/index.svelte';
	import { plural } from './sentence';
	import type { Snippet } from 'svelte';
	import { fly } from 'svelte/transition';

	/**
	 * Where a selection's verb lives.
	 *
	 * Every list that can act on a selection puts the same capsule in the same place: floating at
	 * the bottom centre of the content, saying how much space and how many items, with the verb at
	 * its right. It is absent at zero — an empty selection has nothing to say and no verb to offer.
	 *
	 * Phase 64 took it off the window's edge. It is an object that arrives when there is something
	 * to do, and the confirmation it asks for opens out of it (`data-dialog-origin`, read by
	 * `ConfirmDialogShell`), so the preview is visibly about *this* selection.
	 *
	 * The buttons are the caller's: the capsule does not know what the verb is, only where it goes.
	 */
	interface Props {
		count: number;
		/** Singular and plural noun for the count: `['item', 'items']`. */
		noun?: [Plain, Plain];
		/** The selection's total, already formatted: "1.2 GB". */
		size?: string;
		/** Everything the list could act on, already formatted: "4.2 GB". Needs `size`. */
		total?: string;
		children: Snippet;
	}

	const { count, noun = ['item', 'items'], size, total, children }: Props = $props();

	const summary = $derived(t('{what} selected', { what: plural(count, ...noun) }));
</script>

{#if count > 0}
	<div class="action-bar" role="region" aria-label={t('Selection')} data-dialog-origin out:fly={{ y: 24, duration: 160 }}>
		<p class="summary" aria-live="polite">
			{#if size}
				<span class="size" data-figure>{size}</span>
				{#if total}<span class="total">{t('of {total}', { total })}</span>{/if}
			{/if}
			<span class="count" class:alone={!size}>{summary}</span>
		</p>
		<div class="verbs">
			{@render children()}
		</div>
	</div>
{/if}

<style>
	.action-bar {
		position: sticky;
		bottom: var(--space-3);
		z-index: var(--z-sticky);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-6);
		align-self: center;
		width: max-content;
		max-width: 100%;
		margin: auto auto 0;
		padding: 10px 10px 10px var(--space-5);
		border-radius: var(--radius-lg);
		background: var(--color-surface-3);
		box-shadow: var(--shadow-overlay);
		animation: arrive var(--motion-spring) var(--ease-spring);
	}

	.summary {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		white-space: nowrap;
	}

	.size {
		font-size: var(--text-lg);
		font-weight: var(--font-weight-semibold);
		letter-spacing: var(--tracking-lg);
		color: var(--color-ink);
	}

	.count.alone {
		font-size: var(--text-base);
		font-weight: var(--font-weight-medium);
		color: var(--color-ink);
	}

	.verbs {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}

	/* The bar floats alone over the page, so its verbs are full size whatever the caller asked. */
	.verbs :global(.btn) {
		min-height: var(--control-lg);
		padding-inline: var(--space-4);
		font-size: var(--text-base);
	}

	/* On half a screen the verb comes first: what the whole list holds is on the page above. */
	@media (max-width: 44rem) {
		.action-bar {
			gap: var(--space-3);
			padding-left: var(--space-4);
		}

		.summary {
			flex-wrap: wrap;
			min-width: 0;
			white-space: normal;
		}

		.total {
			display: none;
		}

		.verbs {
			flex: none;
		}

		.verbs :global(.btn) {
			padding-inline: var(--space-3);
		}
	}

	@keyframes arrive {
		from {
			transform: translateY(calc(100% + var(--space-6))) scale(0.94);
			opacity: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.action-bar {
			animation: none;
		}
	}
</style>
