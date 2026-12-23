<script lang="ts">
	import type { Component } from 'svelte';
	import type { Snippet } from 'svelte';

	/**
	 * What a view shows before it has anything to show.
	 *
	 * Four screens said the same thing four ways: a short grey sentence, centred, floating in an
	 * otherwise empty content area. It was honest and it read as unfinished — a line of text
	 * stranded at the top of a thousand-pixel column, with nothing telling the eye where the
	 * screen begins or ends.
	 *
	 * The fix is not more words. It is giving the sentence the same object every other block on
	 * these screens sits in: a surface that occupies the width it has been given, with the
	 * measurement it is waiting for named above the sentence and the thing to do next stated
	 * plainly. "Nothing scanned yet" then reads as a state the screen is in rather than as an
	 * apology for being blank.
	 *
	 * **It never invents an action.** The `action` snippet is optional and only ever holds the
	 * control the view already had — this component starts nothing, and nothing about a screen
	 * with no data may suggest that data exists.
	 *
	 * Phase 22E added `compact`: the vertical space one group on a page can afford. Giving
	 * `SnapRevisionsList` the full `--space-8` block would push the group after it off the fold to
	 * say "nothing scanned yet".
	 *
	 * Phase 64: straight on the page, like every other group. No box around nothing.
	 */
	interface Props {
		/** What is missing, as a noun phrase. Not a sentence: it sits as a heading. */
		title: string;
		/** Why it is missing and what it would cost to have it. One or two lines. */
		description: string;
		/** From `@lucide/svelte`, matching the view's own header icon. */
		icon?: Component<{ size?: number; strokeWidth?: number }>;
		/** The control the view already owns — usually its Scan button. */
		action?: Snippet;
		/** The block at a group's scale, for a view that cannot spare the height. */
		compact?: boolean;
	}

	const { title, description, icon: Icon, action, compact = false }: Props = $props();
</script>

<div class="empty-state bleed" class:compact>
	{#if Icon}
		<span class="mark" aria-hidden="true"><Icon size={compact ? 16 : 20} strokeWidth={1.75} /></span>
	{/if}

	<div class="body">
		<div class="words">
			<p class="title">{title}</p>
			<p class="description">{description}</p>
		</div>

		{#if action}
			<div class="action">{@render action()}</div>
		{/if}
	</div>
</div>

<style>
	/*
	 * Full width, and generous vertically. The width is the point: a block that fills the column
	 * it is in belongs to the screen, and a centred paragraph half its width is a note left on
	 * one. The vertical padding is `--space-8` from the scale rather than a round
	 * `2rem` chosen per view, which is how the four of these drifted apart in the first place.
	 *
	 * Phase 61B: set like the page header above it — the glyph bare beside the words, everything
	 * on one left edge — instead of a centred stack under an icon in a disc. A centred block with
	 * a tinted disc is the generic empty state of every template; this one reads as part of the
	 * page it sits on.
	 */
	.empty-state {
		display: flex;
		align-items: flex-start;
		gap: var(--space-4);
		width: 100%;
		padding: var(--space-8) var(--bleed);
	}

	/* The same block at a group's scale. Every value still comes off the space scale — the point
	   of the shared component was to stop four views inventing their own padding, and a compact
	   variant that invented its own would be the same mistake at half the size. */
	.empty-state.compact {
		gap: var(--space-3);
		padding: var(--space-5) var(--bleed);
	}

	/* The view's own glyph, at rest: bare and faint, a state rather than a warning. As tall as the
	   title's line box, so the two share a centre line. */
	.mark {
		display: flex;
		align-items: center;
		flex-shrink: 0;
		height: calc(var(--text-lg) * var(--leading-tight));
		color: var(--color-ink-faint);
	}

	.compact .mark {
		height: calc(var(--text-base) * var(--leading-tight));
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		min-width: 0;
	}

	.compact .body {
		gap: var(--space-3);
	}

	/* A snippet may hold more than one control; they sit in a row on the words' left edge. */
	.action {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	/* Held to a readable measure inside a block that is not. The surface fills the column; the
	   sentence does not, because a line of text the full width of a maximised window is a line
	   nobody finishes. */
	.words {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		max-width: 34rem;
	}

	.title {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-lg);
		font-weight: var(--font-weight-semibold);
		line-height: var(--leading-tight);
		color: var(--color-ink);
	}

	.compact .title {
		font-size: var(--text-base);
	}

	.description {
		margin: 0;
		font-size: var(--text-base);
		line-height: var(--leading-normal);
		color: var(--color-ink-muted);
	}

	.compact .description {
		font-size: var(--text-sm);
	}
</style>
