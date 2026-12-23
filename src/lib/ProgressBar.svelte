<script lang="ts">
	/**
	 * A progress bar for operations whose end is not known in advance.
	 *
	 * **Indeterminate is the default, and that is the point.** A disk scan cannot know how many
	 * entries it will find until it has found them, so any percentage shown while it runs would
	 * be invented. This project does not invent numbers to look reassuring: the bar animates to
	 * say "still working", and the honest figures — how many items, how many bytes, so far —
	 * live in the caption beside it.
	 *
	 * A determinate mode exists for callers that genuinely know their total (`value` and `max`
	 * together). It is opt-in for the same reason: passing one without the other is a caller
	 * that does not actually know, and it stays indeterminate.
	 */
	interface Props {
		/** Accessible name. Required — a bar nobody can name is a bar nobody can use. */
		label: string;
		/** Live text under the bar: what is known so far, not a guess at what remains. */
		caption?: string;
		/** Only with `max`, and only when the total is real. */
		value?: number;
		max?: number;
	}

	const { label, caption, value, max }: Props = $props();

	const determinate = $derived(
		value !== undefined && max !== undefined && max > 0 && Number.isFinite(value)
	);
	const percent = $derived(
		determinate ? Math.min(100, Math.max(0, (value! / max!) * 100)) : null
	);
</script>

<div class="progress">
	<div
		class="track"
		role="progressbar"
		aria-label={label}
		aria-valuemin={determinate ? 0 : undefined}
		aria-valuemax={determinate ? max : undefined}
		aria-valuenow={determinate ? value : undefined}
	>
		{#if determinate}
			<div class="fill" style="transform: scaleX({percent! / 100})"></div>
		{:else}
			<div class="fill indeterminate"></div>
		{/if}
	</div>

	{#if caption}
		<p class="caption" aria-live="polite">{caption}</p>
	{/if}
</div>

<style>
	.progress {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}

	.track {
		position: relative;
		overflow: hidden;
		height: 4px;
		border-radius: 9999px;
		background: var(--color-surface-2);
		border: 1px solid var(--color-hairline);
	}

	/* Width is fixed at 100% and the fill level is a `scaleX` transform instead, so a determinate
	   bar advancing does not touch layout at all — only `.track`'s own size (fixed at 4px tall,
	   set by its container's width) does, and that never changes as the bar fills. */
	.fill {
		height: 100%;
		width: 100%;
		border-radius: 9999px;
		background: var(--color-ink-muted);
		transform-origin: left;
		transition: transform var(--motion-slow) var(--ease-standard);
	}

	/* Travels rather than fills: nothing about its position claims a fraction of the work. */
	.indeterminate {
		position: absolute;
		width: 35%;
		animation: travel 1.4s cubic-bezier(0.4, 0, 0.2, 1) infinite;
	}

	@keyframes travel {
		0% {
			transform: translateX(-110%);
		}
		100% {
			transform: translateX(320%);
		}
	}

	.caption {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	@media (prefers-reduced-motion: reduce) {
		.indeterminate {
			animation: none;
			position: static;
			width: 100%;
			opacity: 0.35;
		}

		.fill {
			transition: none;
		}
	}
</style>
