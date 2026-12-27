<script module>
	let mounted = false;
</script>

<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { toasts } from './toasts.svelte';
	import { flip } from 'svelte/animate';
	import { fly } from 'svelte/transition';
	import { onDestroy } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import Info from '@lucide/svelte/icons/info';
	import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
	import AlertCircle from '@lucide/svelte/icons/alert-circle';
	import X from '@lucide/svelte/icons/x';

	/* Svelte transitions do not read the media query themselves; under reduced motion a toast
	   appears and leaves in place. */
	const reducedMotion = new MediaQuery('prefers-reduced-motion: reduce');
	const ms = (duration: number) => (reducedMotion.current ? 0 : duration);

	let isPrimary = false;
	if (!mounted) {
		mounted = true;
		isPrimary = true;
	}

	onDestroy(() => {
		if (isPrimary) {
			mounted = false;
		}
	});
</script>

<!--
	Phase 61B: toasts live at the bottom-right, away from the window controls they used to sit on,
	and stacked above where a view's sticky ActionBar would be — the verb a toast confirms is
	usually one that bar just ran. They rise from below and leave the same way (Phase 24G's
	symmetric path, re-aimed). The kind is said by the icon's semantic colour, never by a stripe.
-->
{#if isPrimary}
<div class="toast-layer" aria-live="polite">
	{#each toasts.toasts as toast (toast.id)}
		<div
			class="toast {toast.type}"
			animate:flip={{ duration: ms(240) }}
			in:fly={{ y: 12, duration: ms(240) }}
			out:fly={{ y: 12, duration: ms(180) }}
		>
			<span class="kind" aria-hidden="true">
				{#if toast.type === 'success'}
					<CheckCircle2 size={16} strokeWidth={1.75} />
				{:else if toast.type === 'error'}
					<AlertCircle size={16} strokeWidth={1.75} />
				{:else}
					<Info size={16} strokeWidth={1.75} />
				{/if}
			</span>

			<p class="message {toast.type === 'error' ? 'error' : 'status'}" role={toast.type === 'error' ? 'alert' : 'status'}>{toast.message}</p>

			<button type="button" class="close-btn" onclick={() => toasts.remove(toast.id)} aria-label={t('Close notification')}>
				<X size={14} strokeWidth={1.75} aria-hidden="true" />
			</button>
		</div>
	{/each}
</div>
{/if}

<style>
	/* Inside the window's own frame: past the transparent inset, the shell gutter and the content
	   column's scrollbar on the right; past the inset, the gutter and one ActionBar's height at
	   the bottom, so a toast never covers the bar's verbs. */
	.toast-layer {
		position: fixed;
		right: calc(var(--window-inset) + var(--shell-gutter) + var(--scrollbar-width) + var(--space-4));
		bottom: calc(var(--window-inset) + var(--shell-gutter) + var(--control-lg) + 2 * var(--space-3) + var(--space-4));
		z-index: var(--z-toast);
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: var(--space-2);
		pointer-events: none;
	}

	.toast {
		pointer-events: auto;
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		width: max-content;
		max-width: 24rem;
		padding: var(--space-3) var(--space-3) var(--space-3) var(--space-4);
		background: var(--color-surface-1);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-overlay);
	}

	/* One line box tall, so the icon centres on the message's first line. */
	.kind {
		display: flex;
		align-items: center;
		flex-shrink: 0;
		height: calc(var(--text-sm) * var(--leading-normal));
	}

	/* Semantic, not accent: a success icon means the same thing on every tab, so it is the
	   classification green rather than whatever colour the section happened to carry. */
	.success .kind {
		color: var(--color-safe-text);
	}

	.error .kind {
		color: var(--color-danger);
	}

	.info .kind {
		color: var(--color-ink-muted);
	}

	.message {
		flex: 1;
		min-width: 0;
		margin: 0;
		font-size: var(--text-sm);
		line-height: var(--leading-normal);
		color: var(--color-ink);
		overflow-wrap: break-word;
	}

	.close-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: calc(var(--text-sm) * var(--leading-normal));
		height: calc(var(--text-sm) * var(--leading-normal));
		padding: 0;
		border: none;
		border-radius: var(--radius-xs);
		background: transparent;
		color: var(--color-ink-faint);
		cursor: pointer;
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.close-btn:hover {
		color: var(--color-ink);
	}

	@media (prefers-reduced-motion: reduce) {
		.close-btn {
			transition: none;
		}
	}
</style>
