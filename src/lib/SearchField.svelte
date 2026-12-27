<script lang="ts">
	import { t } from './i18n/index.svelte';
	import Search from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';

	/**
	 * The search input, extracted from `Toolbar.svelte` so any view can offer one from the
	 * page header instead of only the process list.
	 *
	 * The two shortcuts come with it, because they were the good part: `/` focuses the field
	 * from anywhere, Escape clears it. Both are what `htop`, `less` and every browser have
	 * already taught people, and neither is discoverable enough to be worth reinventing.
	 *
	 * `type="search"` keeps the semantics; the browser's own clear button is suppressed in
	 * favour of one that matches everything else on screen.
	 */
	interface Props {
		value: string;
		placeholder?: string;
		ariaLabel: string;
		/** A count, or anything else worth saying about the current match set. */
		hint?: string;
		/** Off for a field that is not the view's primary search. */
		shortcut?: boolean;
		onSearch: (value: string) => void;
	}

	const {
		value,
		placeholder = t('Search'),
		ariaLabel,
		hint,
		shortcut = true,
		onSearch
	}: Props = $props();

	let field = $state<HTMLInputElement | null>(null);

	function onWindowKeydown(event: KeyboardEvent) {
		if (!shortcut) return;

		// Never steal a keystroke from someone already typing somewhere else.
		const typingElsewhere =
			(event.target instanceof HTMLInputElement ||
				event.target instanceof HTMLTextAreaElement) &&
			event.target !== field;
		if (typingElsewhere) return;

		if (event.key === '/' && event.target !== field) {
			event.preventDefault();
			field?.focus();
		} else if (event.key === 'Escape' && event.target === field && value !== '') {
			event.preventDefault();
			onSearch('');
		}
	}
</script>

<svelte:window onkeydown={onWindowKeydown} />

<div class="search-field">
	<Search size={14} strokeWidth={1.5} aria-hidden="true" />
	<input
		bind:this={field}
		type="search"
		{placeholder}
		aria-label={ariaLabel}
		{value}
		oninput={(event) => onSearch(event.currentTarget.value)}
	/>
	{#if hint}
		<span class="hint">{hint}</span>
	{/if}
	{#if value}
		<button type="button" class="clear" aria-label={t('Clear search')} onclick={() => onSearch('')}>
			<X size={13} strokeWidth={1.75} aria-hidden="true" />
		</button>
	{/if}
</div>

<style>
	.search-field {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		padding: 0 var(--space-2);
		height: 1.875rem;
		border: 1px solid var(--color-hairline);
		border-radius: var(--radius-md);
		background: var(--color-surface-1);
		color: var(--color-ink-faint);
		transition: border-color var(--motion-fast) var(--ease-standard);
	}

	.search-field:focus-within {
		border-color: color-mix(in srgb, var(--color-hairline) 40%, var(--color-ink) 60%);
	}

	input {
		flex: 1;
		min-width: 0;
		padding: 0;
		border: none;
		background: transparent;
		color: var(--color-ink);
		font: inherit;
		font-size: 0.8125rem;
	}

	input:placeholder-shown {
		text-overflow: ellipsis;
	}

	input::placeholder {
		color: var(--color-ink-faint);
	}

	input:focus {
		outline: none;
	}

	/* The engine's own clear affordance, in the engine's own style. Ours is beside it. */
	input::-webkit-search-cancel-button {
		display: none;
	}

	.hint {
		font-size: 0.75rem;
		color: var(--color-ink-faint);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.clear {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.125rem;
		height: 1.125rem;
		flex-shrink: 0;
		padding: 0;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-ink-faint);
		cursor: pointer;
	}

	.clear:hover {
		color: var(--color-ink);
		background: color-mix(in srgb, var(--color-ink) 8%, transparent);
	}

	.clear:focus-visible {
		outline: 2px solid var(--color-ink-muted);
		outline-offset: 1px;
	}

	@media (prefers-reduced-motion: reduce) {
		.search-field {
			transition: none;
		}
	}
</style>
