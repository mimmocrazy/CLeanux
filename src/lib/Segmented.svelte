<script lang="ts" generics="T extends string">
	/**
	 * Phase 64 — two or three readings of one picture, one at a time. The thumb travels to the
	 * choice; the picture beside it reshapes at the same moment. For places to go, `InnerTabs`.
	 */
	interface Props {
		options: { value: T; label: string }[];
		value: T;
		label: string;
		onChange: (value: T) => void;
	}

	const { options, value, label, onChange }: Props = $props();

	let buttons = $state<(HTMLButtonElement | null)[]>([]);
	let thumb = $state({ left: 0, width: 0 });
	const index = $derived(Math.max(0, options.findIndex((option) => option.value === value)));

	$effect(() => {
		const button = buttons[index];
		if (!button) return;
		const place = () => (thumb = { left: button.offsetLeft, width: button.offsetWidth });
		place();
		void document.fonts?.ready.then(place);
	});

	function onKeydown(event: KeyboardEvent) {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		if (step === undefined) return;
		event.preventDefault();
		const next = (index + step + options.length) % options.length;
		onChange(options[next].value);
		buttons[next]?.focus();
	}
</script>

<div class="segmented" role="radiogroup" aria-label={label}>
	<span class="thumb" class:placed={thumb.width > 0} style:width="{thumb.width}px" style:transform="translateX({thumb.left}px)" aria-hidden="true"></span>
	{#each options as option, i (option.value)}
		<button
			bind:this={buttons[i]}
			type="button"
			role="radio"
			aria-checked={option.value === value}
			tabindex={option.value === value ? 0 : -1}
			onclick={() => onChange(option.value)}
			onkeydown={onKeydown}
		>
			{option.label}
		</button>
	{/each}
</div>

<style>
	.segmented {
		position: relative;
		display: flex;
		flex-shrink: 0;
		padding: 3px;
		border-radius: var(--radius-md);
		background: color-mix(in srgb, var(--color-ink) 7%, transparent);
	}

	.thumb {
		position: absolute;
		left: 0;
		top: 3px;
		bottom: 3px;
		border-radius: var(--radius-sm);
		background: var(--color-surface-3);
		box-shadow: var(--shadow-raised);
		opacity: 0;
	}

	.thumb.placed {
		opacity: 1;
		transition:
			transform var(--motion-spring) var(--ease-spring),
			width var(--motion-spring) var(--ease-spring);
	}

	button {
		position: relative;
		height: var(--control-sm);
		padding: 0 var(--space-4);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-ink-muted);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: var(--font-weight-medium);
		cursor: pointer;
		transition: color var(--motion-base) var(--ease-standard);
	}

	button:hover,
	button[aria-checked='true'] {
		color: var(--color-ink);
	}

	@media (prefers-reduced-motion: reduce) {
		.thumb.placed,
		button {
			transition: none;
		}
	}
</style>
