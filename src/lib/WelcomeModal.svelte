<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { fade, fly } from 'svelte/transition';
	import { easeStandard, MOTION_FAST, MOTION_SLOW } from './motion';
	import Gauge from '@lucide/svelte/icons/gauge';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import AppWindow from '@lucide/svelte/icons/app-window';
	import HardDrive from '@lucide/svelte/icons/hard-drive';
	import Brush from '@lucide/svelte/icons/brush';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Plug from '@lucide/svelte/icons/plug';

	let { onComplete } = $props<{
		onComplete: () => void;
	}>();

	let step = $state(0);
	let dialogEl = $state<HTMLDivElement | null>(null);
	let nextButton = $state<HTMLButtonElement | null>(null);

	const titleId = $props.id();

	/**
	 * Phase 61E: seven pages of one introduction, each saying what a part of the app does in the
	 * words its own screen uses — no claim the app does not keep. The glyph is plain ink: a
	 * coloured ring was a tile icon, and a tinted first step was a glow.
	 */
	const steps = [
		{
			title: t('Welcome to CLeanux'),
			description:
				t('See what this machine is doing and what it can give back. Nothing is changed until you have seen exactly what will be touched and said yes.'),
			icon: Gauge
		},
		{
			title: t('Nothing happens behind your back'),
			description:
				t('The app runs as you. Anything that needs root goes through a separate helper that asks for your password, does one listed thing, and records it.'),
			icon: ShieldCheck
		},
		{
			title: t('Applications'),
			description:
				t('What is running, grouped by app, with its memory and CPU. Quitting one first lists every process it will signal.'),
			icon: AppWindow
		},
		{
			title: t('Disk usage'),
			description:
				t('Where the space went, folder by folder. Deleting from here is limited to your home folder and always asks first.'),
			icon: HardDrive
		},
		{
			title: t('Cleaner'),
			description:
				t('Caches, trash, leftover app data and old packages, each listed with its size before anything is deleted.'),
			icon: Brush
		},
		{
			title: t('Updates'),
			description:
				t("apt, Snap and Flatpak in one place, only the ones this system has. apt's own preview is shown before anything installs."),
			icon: RefreshCw
		},
		{
			title: t('Ports and Docker'),
			description:
				t('Which process holds which port, and your containers, images and volumes. Freeing a port names the process it will end.'),
			icon: Plug
		}
	];

	const last = $derived(step === steps.length - 1);

	function next() {
		if (!last) {
			step++;
		} else {
			onComplete();
		}
	}

	$effect(() => {
		nextButton?.focus();
	});

	/** Escape skips, the same as the Skip button; Tab stays inside the two buttons. */
	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			onComplete();
			return;
		}
		if (event.key !== 'Tab' || !dialogEl) return;
		const items = Array.from(dialogEl.querySelectorAll<HTMLElement>('button'));
		if (items.length === 0) return;
		const first = items[0];
		const end = items[items.length - 1];
		if (event.shiftKey && document.activeElement === first) {
			event.preventDefault();
			end.focus();
		} else if (!event.shiftKey && document.activeElement === end) {
			event.preventDefault();
			first.focus();
		}
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div class="backdrop" transition:fade={{ duration: MOTION_SLOW }}>
	<div
		class="modal overlay"
		bind:this={dialogEl}
		role="dialog"
		aria-modal="true"
		aria-labelledby={titleId}
		transition:fly={{ y: 20, duration: MOTION_SLOW, delay: MOTION_FAST, easing: easeStandard }}
	>
		<div class="content-wrapper">
			{#key step}
				{@const Glyph = steps[step].icon}
				<div
					class="step-content"
					in:fly={{ x: 20, duration: MOTION_SLOW, delay: MOTION_FAST, easing: easeStandard }}
					out:fly={{ x: -20, duration: MOTION_SLOW, easing: easeStandard }}
				>
					<span class="glyph" aria-hidden="true"><Glyph size={28} strokeWidth={1.5} /></span>
					<h2 id={titleId}>{steps[step].title}</h2>
					<p>{steps[step].description}</p>
				</div>
			{/key}
		</div>

		<div class="controls">
			<span class="count">{t('{n} of {total}', { n: step + 1, total: steps.length })}</span>
			<div class="buttons">
				{#if !last}
					<button type="button" class="btn btn-secondary" onclick={onComplete}>{t('Skip')}</button>
				{/if}
				<button type="button" class="btn btn-primary" bind:this={nextButton} onclick={next}>
					{last ? t('Get started') : t('Next')}
				</button>
			</div>
		</div>
	</div>
</div>

<style>
	.backdrop {
		position: fixed;
		/* Phase 39B: matches the window's own rounded, inset shape — see `App.svelte`'s
		   `.app-shell`. A full-bleed `inset: 0` would square the corners off. */
		inset: var(--window-inset);
		border-radius: var(--window-radius);
		z-index: 10000;
		/* No blur: DESIGN.md bans backdrop-filter project-wide (WebKitGTK's support is
		   unreliable) — the scrim's own opacity is what separates the dialog from the page. */
		background: var(--color-scrim);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1.5rem;
	}

	/* The confirm dialogs' narrow width and padding: one family of things that float. */
	.modal {
		width: 100%;
		max-width: var(--dialog-narrow);
		padding: var(--space-7) var(--space-6) var(--space-6);
		display: flex;
		flex-direction: column;
		gap: var(--space-7);
		position: relative;
		overflow: hidden;
	}

	/* The steps cross-fade in place, so the frame holds the tallest one's height. */
	.content-wrapper {
		position: relative;
		min-height: 11rem;
	}

	.step-content {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
	}

	.glyph {
		display: flex;
		color: var(--color-ink);
		margin-bottom: var(--space-4);
	}

	h2 {
		margin: 0;
		font-size: var(--text-xl);
		font-weight: var(--font-weight-semibold);
		letter-spacing: var(--tracking-xl);
		line-height: var(--leading-tight);
		color: var(--color-ink);
		text-wrap: balance;
	}

	p {
		margin: var(--space-3) 0 0;
		font-size: var(--text-base);
		line-height: var(--leading-normal);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.controls {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}

	.count {
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.buttons {
		display: flex;
		gap: var(--space-2);
	}
</style>
