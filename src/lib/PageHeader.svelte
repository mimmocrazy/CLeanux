<script lang="ts">
	import type { Snippet } from 'svelte';
	import RefreshControl from './RefreshControl.svelte';

	/**
	 * The page header. The same anatomy on every screen but Home, top to bottom:
	 *   1. the title, large, and one line with what this screen measured (`headerFigures.ts`);
	 *   2. the stage — the screen's picture, when it has one (the Cleaner's slab, Phase 64);
	 *   3. the sub-view tabs (optional) and a filter row under them (optional).
	 *
	 * Phase 64 dropped the section's glyph from beside the title: the rail already shows it, lit,
	 * on the same line. Refresh is `RefreshControl`, never a filled button. A screen's verb lives
	 * in its `ActionBar`.
	 *
	 * The header is a drag region: the window has no system titlebar, and this is the strip a
	 * person reaches for to move it. The window controls sit in their own band above it
	 * (`Titlebar.svelte`); the title starts below that band (`--page-header-top`), so
	 * `--titlebar-reserve` is zero and the first row runs to the right edge.
	 */
	interface Props {
		title: string;
		subtitle?: string;
		/** The screen's picture. It gives itself a height; the header gives it the full width. */
		stage?: Snippet;
		/** When the figures on this screen were last read. Shown as "updated 14:02". */
		updatedAt?: Date | null;
		onRefresh?: () => void;
		refreshing?: boolean;
		actions?: Snippet;
		tabs?: Snippet;
		filters?: Snippet;
		scrolled?: boolean;
	}

	const {
		title,
		subtitle,
		stage,
		updatedAt = null,
		onRefresh,
		refreshing = false,
		actions,
		tabs,
		filters,
		scrolled = false
	}: Props = $props();
</script>

<header class="page-header" class:scrolled data-tauri-drag-region>
	<div class="title-row" data-tauri-drag-region>
		<div class="titles">
			<h1>{title}</h1>
			{#if subtitle}
				<p class="subtitle">{subtitle}</p>
			{/if}
		</div>

		{#if actions || onRefresh}
			<div class="actions">
				{#if actions}{@render actions()}{/if}
				{#if onRefresh}
					<RefreshControl {title} {updatedAt} {refreshing} {onRefresh} />
				{/if}
			</div>
		{/if}
	</div>

	{#if stage}
		<div class="stage">
			{@render stage()}
		</div>
	{/if}

	{#if tabs}
		<div class="tabs-row">
			{@render tabs()}
		</div>
	{/if}

	{#if filters}
		<div class="filters-row">
			{@render filters()}
		</div>
	{/if}
</header>

<style>
	.page-header {
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		padding: var(--page-header-top) calc(var(--page-gutter) + var(--scrollbar-width)) 0 var(--page-gutter);
		border-bottom: 1px solid transparent;
		transition: border-color var(--motion-base) var(--ease-standard);
	}

	.page-header.scrolled {
		border-bottom-color: var(--color-hairline);
	}

	/* Phase 39D: the row wraps, so on a narrow window the actions drop under the title rather
	   than squeezing it. `.titles` needs a real basis for that — at `flex: 1` (basis 0) the row
	   would never run out of room and never wrap. */
	.title-row {
		position: relative;
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: var(--space-3);
		padding-right: var(--titlebar-reserve);
		padding-bottom: var(--space-6);
	}

	.titles {
		display: flex;
		flex-direction: column;
		flex: 1 1 18rem;
		gap: var(--space-1);
		min-width: 0;
	}

	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-4xl);
		font-weight: 620;
		letter-spacing: var(--tracking-4xl);
		line-height: var(--leading-tight);
		color: var(--color-ink);
	}

	.subtitle {
		margin: 0;
		max-width: 100ch;
		text-wrap: pretty;
		font-size: var(--text-base);
		line-height: var(--leading-normal);
		color: var(--color-ink-muted);
	}

	/* Centred on the title's line box, not the subtitle's: the timestamp belongs to the page. */
	.actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-shrink: 0;
		min-height: calc(var(--text-4xl) * var(--leading-tight));
	}

	/* Above the scrolling content: while the slab travels in from Home it crosses the list. */
	.stage {
		position: relative;
		z-index: var(--z-raised);
		padding-block: var(--space-3) var(--space-5);
	}

	/* No overflow of its own: the tab list scrolls itself (InnerTabs), so the disclosure menu
	   beside it can drop below the strip without being clipped. */
	.tabs-row {
		min-width: 0;
	}

	/* Tight under the tabs, and with room below for the line that appears when the list scrolls:
	   without it the line touches the search field. */
	.filters-row {
		padding-block: var(--space-3);
	}

	/* Phase 74: a small window needs the height for the list. The title and Refresh share the
	   first line, and what the screen measured runs the whole width under them. */
	@media (max-width: 52rem) {
		.title-row {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 0 var(--space-3);
			padding-bottom: var(--space-4);
		}

		.titles {
			display: contents;
		}

		h1 {
			font-size: var(--text-3xl);
		}

		.subtitle {
			grid-area: 2 / 1 / auto / -1;
		}

		.actions {
			min-height: calc(var(--text-3xl) * var(--leading-tight));
		}

		.stage {
			padding-block: 0 var(--space-3);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.page-header {
			transition: none;
		}
	}
</style>
