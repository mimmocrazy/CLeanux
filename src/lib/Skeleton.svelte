<script lang="ts">
	/**
	 * Placeholder blocks that hold the space a result is about to occupy.
	 *
	 * Two jobs, and the second is the one worth the component. The first is telling the user
	 * something is coming. The second is that the panel does not jump when it arrives: a bare
	 * "Measuring…" line is one line tall, so a finished scan shoves the whole view down by
	 * several hundred pixels the moment it lands, and anything the user had aimed at moves.
	 *
	 * This is scenery, not content: `aria-hidden`, because a screen reader announcing eight
	 * empty boxes is worse than silence. The operation's real status belongs to the
	 * `ProgressBar` caption beside it, which is `aria-live`.
	 */
	interface Props {
		/** How many placeholder rows to draw. */
		rows?: number;
		/** Row height, any CSS length. Defaults to the list row height the result will have. */
		height?: string;
	}

	const { rows = 6, height = 'var(--row-height)' }: Props = $props();

	// Phase 61B: shaped like what replaces it — ruled rows with a name on the left and a figure on
	// the right, the anatomy every list in the Spec Sheet shares — rather than a stack of grey
	// slabs. Name widths repeat on a short cycle so the block reads as a list.
	const widths = ['38%', '52%', '44%', '30%', '47%', '35%'];
</script>

<div class="skeleton bleed" aria-hidden="true">
	{#each Array.from({ length: rows }, (_, index) => index) as index (index)}
		<div class="row" style="height: {height}">
			<span class="bar" style="width: {widths[index % widths.length]}"></span>
			<span class="bar figure"></span>
		</div>
	{/each}
</div>

<style>
	.skeleton {
		display: flex;
		flex-direction: column;
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-6);
		padding: 0 var(--bleed);
	}

	/* A line of text's x-height, not a box: the placeholder is for words and figures. */
	.bar {
		height: var(--space-2);
		border-radius: var(--radius-xs);
		background: var(--color-surface-2);
		animation: breathe calc(6 * var(--motion-slow)) var(--ease-standard) infinite;
	}

	.figure {
		width: var(--space-8);
	}

	/* Staggered so the block has a direction, the way a list fills top-down. */
	.row:nth-child(2n) .bar {
		animation-delay: var(--motion-fast);
	}

	.row:nth-child(3n) .bar {
		animation-delay: var(--motion-slow);
	}

	@keyframes breathe {
		0%,
		100% {
			opacity: 0.5;
		}
		50% {
			opacity: 1;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.bar {
			animation: none;
			opacity: 0.7;
		}
	}
</style>
