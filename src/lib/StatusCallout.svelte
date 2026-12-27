<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { Snippet } from 'svelte';
	import Info from '@lucide/svelte/icons/info';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import CircleX from '@lucide/svelte/icons/circle-x';

	/**
	 * Phase 61B — one shape for "something you should know about this screen".
	 *
	 * Info, a warning, or a failure — the last one with a way out. Before this, six screens had no
	 * error state at all and a failed scan looked exactly like one that had not run yet. Set the way
	 * a datasheet sets a caution: a kind ("Error") in the tone's colour, then the text in ink. No
	 * tinted box, no coloured edge stripe. Phase 64 set it in a well, the one filled surface a page has.
	 */
	interface Props {
		tone?: 'info' | 'warn' | 'error';
		title: string;
		/** Plain text detail. Use `children` instead for markup. */
		message?: string;
		children?: Snippet;
		onRetry?: () => void;
		retryLabel?: string;
		/** Greys the action out while what it started is still running. */
		retryDisabled?: boolean;
	}

	const { tone = 'info', title, message, children, onRetry, retryLabel = t('Try again'), retryDisabled = false }: Props = $props();

	const Icon = $derived(tone === 'error' ? CircleX : tone === 'warn' ? TriangleAlert : Info);
	const kind = $derived(tone === 'error' ? t('Error') : tone === 'warn' ? t('Check first') : t('Note'));
</script>

<div class="callout well {tone}" role={tone === 'error' ? 'alert' : 'status'}>
	<span class="icon" aria-hidden="true"><Icon size={16} strokeWidth={1.75} /></span>
	<div class="body">
		<p class="title"><span class="kind spec-label">{kind}</span>{title}</p>
		{#if message}<p class="message">{message}</p>{/if}
		{#if children}{@render children()}{/if}
	</div>
	{#if onRetry}
		<button type="button" class="btn btn-sm" onclick={onRetry} disabled={retryDisabled}>{retryLabel}</button>
	{/if}
</div>

<style>
	.callout {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: start;
		gap: var(--space-3);
		padding: var(--space-4) var(--space-5);
	}

	.info {
		--tone: var(--color-info);
	}

	.warn {
		--tone: var(--color-check-text);
	}

	.error {
		--tone: var(--color-danger);
	}

	.icon {
		display: flex;
		padding-top: 2px;
		color: var(--tone);
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}

	p {
		margin: 0;
	}

	.title {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		font-size: var(--text-base);
		font-weight: var(--font-weight-medium);
		color: var(--color-ink);
	}

	.kind {
		color: var(--tone);
	}

	.message {
		font-size: var(--text-sm);
		line-height: var(--leading-normal);
		color: var(--color-ink-muted);
	}
</style>
