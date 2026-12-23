<script lang="ts">
	/**
	 * A standalone filter/selection pill — "Purge style" per the user's brief. Active state
	 * uses the same neutral surface-2 step as everything else post-16C (see the "Step-Not-
	 * Ring Rule" in DESIGN.md): no color, no ring, no glow. First consumer:
	 * Toolbar.svelte's refresh-interval control (Phase 17C), replacing its joined
	 * `<fieldset>` segmented look with a row of separately-clickable chips.
	 */
	interface Props {
		label: string;
		active: boolean;
		onClick: () => void;
		count?: number;
	}

	const { label, active, onClick, count }: Props = $props();
</script>

<button type="button" class="chip" class:active aria-pressed={active} onclick={onClick}>
	{label}
	{#if count !== undefined}
		<span class="count">{count}</span>
	{/if}
</button>

<style>
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.35rem 0.75rem;
		border-radius: 9999px;
		border: 1px solid var(--color-hairline);
		background: transparent;
		color: var(--color-ink-muted);
		font: inherit;
		font-size: 0.8rem;
		white-space: nowrap;
		cursor: pointer;
		transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease,
			transform 0.15s ease;
	}

	.chip:hover {
		border-color: color-mix(in srgb, var(--color-hairline) 60%, var(--color-ink) 40%);
		color: var(--color-ink);
	}

	/* Press feedback (Phase 24G): respond on pointer-down, not on click completion. */
	.chip:active {
		transform: scale(0.97);
	}

	.chip.active {
		background: var(--color-surface-2);
		border-color: var(--color-surface-2);
		color: var(--color-ink);
	}

	.count {
		font-variant-numeric: tabular-nums;
		opacity: 0.75;
	}

	@media (prefers-reduced-motion: reduce) {
		.chip {
			transition: none;
		}

		.chip:active {
			transform: none;
		}
	}
</style>
