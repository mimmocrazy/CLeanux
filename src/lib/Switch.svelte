<script lang="ts">
	/**
	 * An on/off setting that takes effect the moment it moves.
	 *
	 * That last clause is the whole rule for choosing this over `Checkbox`. A switch promises
	 * immediate effect, so anything that opens a confirmation dialog must **not** be one —
	 * `UnitsList` and `AutostartList`'s Enable/Disable stay buttons for exactly that reason.
	 * A switch that flips, raises a dialog and then springs back if you cancel is a control
	 * lying about what it just did, and this project's transparency rule is the reason not to
	 * build it.
	 *
	 * `role="switch"` on a real `<button>`: a switch is not a checkbox with rounded corners,
	 * and a screen reader should say "on"/"off" rather than "checked".
	 */
	interface Props {
		checked?: boolean;
		disabled?: boolean;
		/**
		 * Rendered inside the control. A switch is a `<button>`, and a button's own text *is*
		 * its accessible name — which is why the label goes in here rather than in a `<label>`
		 * wrapped around it. It also makes the whole row the hit target, and needs no `id`,
		 * so a card rendered twice on one screen cannot collide with itself.
		 */
		label?: string;
		/** For a switch with no visible label. */
		ariaLabel?: string;
		onCheckedChange?: (value: boolean) => void;
	}

	let {
		checked = $bindable(false),
		disabled = false,
		label,
		ariaLabel,
		onCheckedChange
	}: Props = $props();

	function toggle() {
		checked = !checked;
		onCheckedChange?.(checked);
	}
</script>

<button
	type="button"
	role="switch"
	class="switch"
	aria-checked={checked}
	aria-label={ariaLabel}
	{disabled}
	onclick={toggle}
>
	<span class="track" aria-hidden="true">
		<span class="knob"></span>
	</span>
	{#if label}
		<span class="switch-label">{label}</span>
	{/if}
</button>

<style>
	.switch {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		padding: 0;
		border: none;
		background: none;
		color: var(--color-ink-muted);
		font: inherit;
		font-size: 0.82rem;
		text-align: left;
		cursor: pointer;
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.track {
		position: relative;
		display: inline-flex;
		align-items: center;
		width: 1.75rem;
		height: 1rem;
		flex-shrink: 0;
		border: 1px solid var(--color-hairline);
		border-radius: var(--radius-pill);
		background: transparent;
		transition:
			background-color var(--motion-fast) var(--ease-standard),
			border-color var(--motion-fast) var(--ease-standard),
			transform var(--motion-fast) var(--ease-standard);
	}

	/* Press feedback (Phase 24G): the track, not the knob — the knob already owns
	   `transform: translateX(...)` for its on/off slide, so scaling it directly would clobber
	   that. The track has no transform of its own, so it takes the press-scale instead. */
	.switch:active:not(:disabled) .track {
		transform: scale(0.94);
	}

	.knob {
		position: absolute;
		left: 2px;
		width: 0.625rem;
		height: 0.625rem;
		border-radius: var(--radius-pill);
		background: var(--color-ink-muted);
		transition:
			transform var(--motion-fast) var(--ease-standard),
			background-color var(--motion-fast) var(--ease-standard);
	}

	.switch:hover:not(:disabled) {
		color: var(--color-ink);
	}

	.switch:hover:not(:disabled) .track {
		border-color: color-mix(in srgb, var(--color-hairline) 40%, var(--color-ink) 60%);
	}

	/* Inverted fill again: on is an ink track with a canvas knob. */
	.switch[aria-checked='true'] .track {
		background: var(--color-ink);
		border-color: var(--color-ink);
	}

	.switch[aria-checked='true'] .knob {
		transform: translateX(0.6875rem);
		background: var(--color-canvas);
	}

	.switch[aria-checked='true'] .switch-label {
		color: var(--color-ink);
	}

	.switch:focus-visible {
		outline: 2px solid var(--color-ink-muted);
		outline-offset: 3px;
		border-radius: var(--radius-sm);
	}

	.switch:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	@media (prefers-reduced-motion: reduce) {
		.switch,
		.track,
		.knob {
			transition: none;
		}

		.switch:active:not(:disabled) .track {
			transform: none;
		}
	}
</style>
