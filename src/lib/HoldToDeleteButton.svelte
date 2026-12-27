<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { onDestroy } from 'svelte';

	interface Props {
		onConfirm: () => void;
		durationMs?: number;
		label?: string;
	}

	const { onConfirm, durationMs = 3000, label = t('Hold to delete') }: Props = $props();

	let progress = $state(0);
	let interval: ReturnType<typeof setInterval> | null = null;
	const TICK = 50;

	function start() {
		if (interval) return;
		interval = setInterval(() => {
			progress += TICK / durationMs;
			if (progress >= 1) {
				stop();
				progress = 1;
				onConfirm();
			}
		}, TICK);
	}

	function stop() {
		if (interval) {
			clearInterval(interval);
			interval = null;
		}
		progress = 0;
	}

	/**
	 * Enter/Space hold the same timer a mouse/touch press does — the physical action a keyboard
	 * has no equivalent for, so held-down key repeat stands in for it. `event.repeat` filters the
	 * OS's own key-repeat stream down to "still down", matching `onmousedown` firing once; without
	 * it every repeat event would call `start()` again and reset the interval before it could ever
	 * finish. Space's default (page scroll) is prevented the same way a native button already
	 * suppresses it.
	 */
	function onKeydown(event: KeyboardEvent) {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		if (event.repeat) return;
		start();
	}

	function onKeyup(event: KeyboardEvent) {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		stop();
	}

	onDestroy(() => stop());
</script>

<button
	type="button"
	class="btn btn-destructive hold-to-delete"
	onmousedown={start}
	onmouseup={stop}
	onmouseleave={stop}
	ontouchstart={(e) => { e.preventDefault(); start(); }}
	ontouchend={(e) => { e.preventDefault(); stop(); }}
	onkeydown={onKeydown}
	onkeyup={onKeyup}
	onblur={stop}
>
	<div
		class="progress"
		style="transform: scaleX({progress})"
		role="progressbar"
		aria-hidden={progress === 0 ? 'true' : undefined}
		aria-label={label}
		aria-valuemin={0}
		aria-valuemax={100}
		aria-valuenow={Math.round(progress * 100)}
	></div>
	<span class="label">{label}</span>
</button>

<style>
	.hold-to-delete {
		position: relative;
		overflow: hidden;
		user-select: none;
		-webkit-touch-callout: none;
	}

	.progress {
		position: absolute;
		top: 0;
		left: 0;
		bottom: 0;
		width: 100%;
		background: color-mix(in srgb, var(--color-canvas) 45%, transparent);
		transform-origin: left;
		transition: transform var(--motion-tick) linear;
		z-index: 0;
	}

	.label {
		position: relative;
		z-index: 1;
	}

	/* The fill still advances — it is the feedback that makes holding legible — it just stops
	   being smoothed between the 50 ms ticks that drive it. */
	@media (prefers-reduced-motion: reduce) {
		.progress {
			transition: none;
		}
	}
</style>
