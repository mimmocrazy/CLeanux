<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { WORD_PLATE, WORD_VIEWBOX, WORD_WAVES } from './wordmark';

	/**
	 * A full-panel "nothing to show yet" state: the wordmark of the loading screen, smaller.
	 *
	 * The word is the app's name, never a claim about work in progress: what is happening is said
	 * by `label`, to assistive technology.
	 *
	 * Everything that moves is a layer sliding under a still one (the page colour with the letters
	 * cut out), so the compositor can carry it alone while the main thread is busy with the very
	 * list this is standing in for. Nothing starts from invisible: if no animation ever ran, the
	 * word would still be there, in colour.
	 */
	interface Props {
		/** What the app is doing right now. */
		label?: string;
	}

	let { label = t('Reading your system') }: Props = $props();
</script>

<div class="loader" role="status" aria-label={label}>
	<div class="loader-word" aria-hidden="true">
		<div class="sea">
			{#each WORD_WAVES as wave (wave.tone)}
				<div class="wave {wave.tone}">
					<svg viewBox="0 0 800 100" preserveAspectRatio="none"><path d={wave.d} /></svg>
				</div>
			{/each}
		</div>
		<svg class="plate" viewBox={WORD_VIEWBOX} preserveAspectRatio="none">
			<path fill-rule="evenodd" d={WORD_PLATE} />
		</svg>
	</div>
</div>

<style>
	.loader {
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 16rem;
		padding: var(--space-8) var(--space-4);
	}

	.loader-word {
		position: relative;
		width: min(22rem, 100%);
		aspect-ratio: 398.84 / 79.1;
		overflow: hidden;
	}

	.sea {
		position: absolute;
		inset: 1px;
		overflow: hidden;
		background: var(--color-ink);
	}

	.wave {
		position: absolute;
		inset: 0 auto 0 0;
		width: 200%;
		will-change: transform;
		animation: loader-flow linear infinite;
	}

	svg {
		display: block;
		width: 100%;
		height: 100%;
	}

	.plate {
		position: absolute;
		inset: 0;
		fill: var(--color-canvas);
		will-change: transform;
	}

	.violet {
		fill: var(--flow-violet);
		animation-duration: 7.2s;
	}

	.pink {
		fill: var(--flow-pink);
		animation-duration: 6.1s;
	}

	.orange {
		fill: var(--flow-orange);
		animation-duration: 5.2s;
	}

	.yellow {
		fill: var(--flow-yellow);
		animation-duration: 4.4s;
	}

	@keyframes loader-flow {
		to {
			transform: translateX(-50%);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.wave {
			animation: none;
		}
	}
</style>
