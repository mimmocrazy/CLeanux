<script lang="ts">
	import { tn } from './i18n/index.svelte';
	import { tick, type Snippet } from 'svelte';
	import { slide } from 'svelte/transition';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Checkbox from './Checkbox.svelte';
	import { reducedMotion } from './spring';
	import { folds } from './stores/folds.svelte';

	/**
	 * A titled list, the same one everywhere in the app: a heading that folds it, and its rows a
	 * step to the right of the heading they belong to.
	 *
	 * The tick box chooses, the rest of the line folds. They are two targets with nothing between
	 * them, so a list is ticked whole and put away in two presses on one line. The heading stays in
	 * sight while its rows scroll, and can be folded from the bottom of a list as from its top.
	 *
	 * It lives inside a `.bleed`: the heading and the rows carry `--bleed` as their own padding, so
	 * text keeps the page's edge and a hover wash runs past it. The arrow hangs in that margin.
	 */
	interface Props {
		/** What remembers it: `<screen>/<list>`. */
		id: string;
		title: string;
		/** How many, right after the title. */
		count?: string | number;
		/** What sets it apart, in a few words on the title's line. */
		qualifier?: string;
		/** What it comes to, over the column of figures it is the sum of. */
		total?: string;
		/** The box that ticks every row. `ticked` says how far a partial choice has got. */
		pick?: { checked: boolean; some: boolean; label: string; ticked?: number; onChange: () => void; disabled?: boolean };
		/** How to read the rows. It folds away with them, unless it is why one would open the list. */
		caption?: string | Snippet;
		captionStays?: boolean;
		action?: Snippet;
		/** Said at the end of the line only while it is folded. */
		folded?: string;
		initially?: boolean;
		/** Open whatever was chosen, and not foldable: a search shows what it found. */
		held?: boolean;
		children?: Snippet;
	}

	const { id, title, count, qualifier, total, pick, caption, captionStays = false, action, folded, initially = true, held = false, children }: Props = $props();

	const foldable = $derived(children !== undefined);
	const open = $derived(held || folds.isOpen(id, initially));

	let section: HTMLElement;
	let head: HTMLElement;
	let duration = $state(220);

	function scrollerOf(from: HTMLElement): HTMLElement | null {
		for (let el = from.parentElement; el; el = el.parentElement) {
			if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
		}
		return null;
	}

	/** Folded from the middle of a long list, the heading stays under the pointer: the rows above
	    the window go at once, and the page is scrolled back by exactly what they took up. */
	async function toggle() {
		const over = head.getBoundingClientRect().top - section.getBoundingClientRect().top;
		const stuck = open && over > 1;
		duration = stuck || reducedMotion() ? 0 : 220;
		await tick();
		folds.set(id, !open);
		if (!stuck) return;
		await tick();
		const scroller = scrollerOf(section);
		if (scroller) scroller.scrollTop -= over;
	}
</script>

{#snippet words()}
	{#if typeof caption === 'string'}{caption}{:else}{@render caption?.()}{/if}
{/snippet}

<section class="fold-group" class:open class:with-pick={pick} aria-label={title} bind:this={section}>
	<header class="fold-head" bind:this={head}>
		{#if pick}
			<label class="fold-pick">
				<Checkbox checked={pick.checked} indeterminate={pick.some && !pick.checked} disabled={pick.disabled} ariaLabel={pick.label} onCheckedChange={pick.onChange} />
			</label>
		{/if}
		<h2>
			{#if foldable}
				<button type="button" class="fold-toggle" aria-expanded={open} disabled={held} onclick={toggle}>
					<span class="fold-chevron" aria-hidden="true"><ChevronRight size={16} /></span>{title}</button>
			{:else}
				{title}
			{/if}
		</h2>
		{#if count !== undefined}<span class="fold-count">{count}</span>{/if}
		{#if qualifier}<span class="fold-qualifier" title={qualifier}>{qualifier}</span>{/if}
		<span class="fold-end">
			{#if folded && !open}<span class="fold-note">{folded}</span>{/if}
			{#if pick?.ticked && !pick.checked}<span class="fold-note">{tn(pick.ticked, '{n} selected|one', '{n} selected')}</span>{/if}
			{#if action}<span class="fold-action">{@render action()}</span>{/if}
			{#if total}<span class="fold-total">{total}</span>{/if}
		</span>
	</header>
	{#if caption && (captionStays || !foldable)}<p class="fold-caption">{@render words()}</p>{/if}
	{#if foldable && open}
		<div class="fold-body" transition:slide={{ duration }}>
			{#if caption && !captionStays}<p class="fold-caption inside">{@render words()}</p>{/if}
			{@render children?.()}
		</div>
	{/if}
</section>

<style>
	.fold-group {
		--fold-indent: 1.25rem;
		min-width: 0;
	}

	/* A row's own tick box stands under the first letter of the title. */
	.with-pick {
		--fold-indent: calc(1.25rem + var(--space-3));
	}

	.fold-head {
		position: sticky;
		top: calc(var(--fold-top, 0px) - var(--scroll-inset-top, 0px));
		z-index: calc(var(--z-sticky) - 1);
		display: flex;
		align-items: center;
		gap: var(--space-3);
		height: var(--row-height);
		padding-inline: var(--bleed);
		border-radius: var(--radius-md);
		background: var(--color-canvas);
	}

	/* A menu opened from this line hangs over the headings after it. */
	.fold-head:has(.fold-action :global([aria-expanded='true'])) {
		z-index: var(--z-menu);
	}

	h2 {
		flex: none;
		margin: 0;
		font-size: var(--text-lg);
		font-weight: var(--font-weight-semibold);
		letter-spacing: var(--tracking-lg);
		color: var(--color-ink);
		white-space: nowrap;
	}

	.fold-toggle {
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		letter-spacing: inherit;
		text-align: left;
		cursor: pointer;
	}

	.fold-toggle:disabled {
		cursor: default;
	}

	/* The whole line folds it. */
	.fold-toggle::after {
		content: '';
		position: absolute;
		inset: 0 0 0 -0.75rem;
		border-radius: var(--radius-md);
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	.fold-toggle:not(:disabled):hover::after {
		background: var(--color-row-wash);
	}

	.fold-toggle:focus-visible {
		outline: none;
	}

	.fold-toggle:focus-visible::after {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}

	/* In the page's margin, so a title starts where every other line of the page does. */
	.fold-chevron {
		position: absolute;
		left: calc(var(--bleed) - 1.25rem);
		top: calc(50% - 8px);
		display: flex;
		color: var(--color-ink-faint);
		transition: transform var(--motion-base) var(--ease-standard);
	}

	.fold-toggle:hover .fold-chevron {
		color: var(--color-ink);
	}

	.open .fold-chevron {
		transform: rotate(90deg);
	}

	/* Bigger than the box: a press that just misses it must not fold the list instead. */
	.fold-pick {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		align-self: stretch;
		margin-right: calc(-1 * var(--space-2));
		padding-right: var(--space-2);
		cursor: pointer;
	}

	.fold-count,
	.fold-qualifier,
	.fold-note {
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
		color: var(--color-ink-muted);
		white-space: nowrap;
	}

	.fold-qualifier,
	.fold-note {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.fold-end {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-4);
		min-width: 0;
		margin-left: auto;
	}

	/* A verb and a size cannot shrink: the words beside the title give way instead. */
	.fold-end:has(.fold-action):not(:has(.fold-note)) {
		flex: none;
	}

	.fold-action {
		position: relative;
		z-index: 1;
		flex: none;
	}

	.fold-total {
		flex: none;
		min-width: 5rem;
		text-align: right;
		font-weight: var(--font-weight-medium);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.fold-body {
		padding-left: var(--fold-indent);
	}

	.fold-caption {
		max-width: 48rem;
		margin: 0;
		padding: 0 var(--bleed) var(--space-2);
		font-size: var(--text-sm);
		line-height: var(--leading-normal);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.with-pick .fold-caption:not(.inside) {
		padding-left: calc(var(--bleed) + var(--fold-indent));
	}

	.fold-caption :global(code) {
		font-family: var(--font-data);
		font-size: var(--text-xs);
		color: var(--color-ink);
		user-select: text;
	}

	/* The heading keeps its height, which what sticks under it counts on; the words after the
	   title take two lines of it. */
	@media (max-width: 52rem) {
		.fold-qualifier {
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			line-clamp: 2;
			font-size: var(--text-xs);
			line-height: 1.3;
			white-space: normal;
		}

		.fold-total {
			min-width: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.fold-chevron,
		.fold-toggle::after {
			transition: none;
		}
	}
</style>
