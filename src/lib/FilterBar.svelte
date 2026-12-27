<script lang="ts">
	import type { Snippet } from 'svelte';
	import SearchField from './SearchField.svelte';

	/**
	 * Phase 61B — the row under a page's tabs that narrows what the list shows.
	 *
	 * Search on the left, the view's other controls on the right (auto-refresh, a size threshold,
	 * a toggle). It replaces `Toolbar`, which stacked search, interval pills and a filled Refresh
	 * button into the header's action slot and wrapped onto two lines at 800px. Refresh itself is
	 * `PageHeader`'s icon button now; nothing here re-reads anything.
	 */
	interface Props {
		/** Absent for a view with nothing to search: its controls then sit alone, on the right. */
		search?: string;
		onSearch?: (value: string) => void;
		searchLabel?: string;
		placeholder?: string;
		/** "12 of 416" while a search is narrowing the list. */
		hint?: string;
		children?: Snippet;
	}

	const { search, onSearch, searchLabel, placeholder, hint, children }: Props = $props();
</script>

<div class="filter-bar">
	{#if onSearch && searchLabel}
		<div class="search">
			<SearchField value={search ?? ''} {placeholder} ariaLabel={searchLabel} {hint} {onSearch} />
		</div>
	{/if}
	{#if children}
		<div class="controls">
			{@render children()}
		</div>
	{/if}
</div>

<style>
	.filter-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		flex-wrap: wrap;
	}

	.search {
		flex: 1 1 14rem;
		max-width: 22rem;
		min-width: 14rem;
	}

	.controls {
		display: flex;
		margin-left: auto;
		align-items: center;
		gap: var(--space-4);
	}

	/* Phase 74: search gives way first, so it and its controls stay on one line. */
	@media (max-width: 52rem) {
		.filter-bar,
		.controls {
			gap: var(--space-3);
		}

		.search {
			flex-basis: 9rem;
			max-width: none;
			min-width: 9rem;
		}
	}
</style>
