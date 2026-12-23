<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import { dialogOrigin, morph } from './dialogMorph';
	import { portal } from './portal';

	/**
	 * Phase 61E: the shell owns the anatomy, so no confirmation can grow its own.
	 *
	 *   head   the title, always a question, and the figures line under it
	 *   body   what will be touched, then the notes — built from the `.dialog-*` classes
	 *   foot   Cancel first, then the one verb, right-aligned
	 *
	 * Two widths, from two tokens (`--dialog-narrow`, `--dialog-wide`). The head and foot stay put
	 * and the body scrolls, so on a short window the verbs never leave the screen.
	 */
	interface Props {
		title: string;
		/** The figures line: "3 items · 1.2 GB". */
		summary?: string;
		size?: 'narrow' | 'wide';
		testId?: string;
		onCancel: () => void;
		children: Snippet;
		actions: Snippet;
	}

	const { title, summary, size = 'narrow', testId, onCancel, children, actions }: Props = $props();

	const titleId = $props.id();

	/** Phase 64: read before the dialog takes the focus — what asked for it, and where it is. */
	const origin = dialogOrigin();

	// The selection's capsule *becomes* the dialog, so it is not also left behind under it.
	onMount(() => {
		if (!origin?.hasAttribute('data-dialog-origin')) return;
		origin.style.opacity = '0';
		return () => {
			origin.style.opacity = '';
		};
	});

	/**
	 * Phase 35: every confirm dialog gets the same keyboard handling from this one shell —
	 * autofocus on open, and a Tab/Shift+Tab focus trap that
	 * cycles only among the dialog's own focusable elements rather than leaking out to the page
	 * behind it. Escape-to-cancel already existed; Enter-to-activate needs no code here at all,
	 * since it's native `<button>` behavior — and `HoldToDeleteButton` (used for the highest-risk
	 * confirmations) already implements its own deliberate hold-timer Enter/Space handling, which
	 * a global Enter-to-click handler here would double-fire against.
	 *
	 * Phase 64: the focus lands on the first of the actions, which is Cancel in every dialog — not
	 * on a box in the body, where a stray Space would turn Quit into Force quit.
	 */
	let dialogEl = $state<HTMLDivElement | null>(null);

	const FOCUSABLE_SELECTOR =
		'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

	function focusableElements(): HTMLElement[] {
		return dialogEl ? Array.from(dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) : [];
	}

	$effect(() => {
		const items = focusableElements();
		(items.find((item) => item.closest('.foot')) ?? items[0])?.focus();
	});

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			onCancel();
			return;
		}
		if (event.key !== 'Tab') return;
		const items = focusableElements();
		if (items.length === 0) return;
		const first = items[0];
		const last = items[items.length - 1];
		if (event.shiftKey && document.activeElement === first) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && document.activeElement === last) {
			event.preventDefault();
			first.focus();
		}
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div
	class="backdrop"
	use:portal
	role="presentation"
	onclick={(event) => event.target === event.currentTarget && onCancel()}
	transition:fade={{ duration: 150 }}
>
	<div
		class="dialog"
		class:wide={size === 'wide'}
		bind:this={dialogEl}
		role="dialog"
		aria-modal="true"
		aria-labelledby={titleId}
		data-testid={testId}
		transition:morph={{ origin }}
	>
		<div class="sheet overlay" data-sheet></div>
		<div class="content" data-content>
			<header class="head">
				<h2 id={titleId}>{title}</h2>
				{#if summary}<p class="summary">{summary}</p>{/if}
			</header>
			<div class="body">
				{@render children()}
			</div>
			<footer class="foot">
				{@render actions()}
			</footer>
		</div>
	</div>
</div>

<style>
	.backdrop {
		position: fixed;
		/* Phase 39B: the window is undecorated, transparent and rounded, so `inset: 0` would paint
		   this scrim over the transparent margin and square off the corners for as long as a
		   dialog is open. Every full-bleed fixed layer wears the same two tokens. */
		inset: var(--window-inset);
		border-radius: var(--window-radius);
		/* No blur: DESIGN.md bans backdrop-filter project-wide (WebKitGTK's support is
		   unreliable) — the scrim's own opacity is what separates the dialog from the page. */
		background: var(--color-scrim);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1.5rem;
		z-index: 10;
	}

	.dialog {
		position: relative;
		display: flex;
		width: 100%;
		max-width: var(--dialog-narrow);
		max-height: 85vh;
	}

	/* The surface and its shadow, apart from the content: the content is clipped while it opens,
	   and a clip would cut the shadow off with it. */
	.sheet {
		position: absolute;
		inset: 0;
		border-radius: var(--radius-xl);
	}

	.content {
		position: relative;
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		overflow: hidden;
		border-radius: var(--radius-xl);
	}

	.dialog.wide {
		max-width: var(--dialog-wide);
	}

	.head {
		padding: var(--space-6) var(--space-6) 0;
	}

	h2 {
		margin: 0;
		font-size: var(--text-xl);
		font-weight: 620;
		letter-spacing: var(--tracking-xl);
		line-height: var(--leading-tight);
		text-wrap: balance;
		overflow-wrap: anywhere;
	}

	.summary {
		margin: var(--space-1) 0 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		min-height: 0;
		overflow-y: auto;
		/* The bottom padding is inside the scroller so a control's halo (the checkbox's 48px hover
		   ring) has room and does not raise a scrollbar; body + foot still add up to --space-6. */
		padding: var(--space-4) var(--space-6);
	}

	.foot {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-6) var(--space-6);
	}

	.foot :global(.btn) {
		min-height: var(--control-lg);
		padding-inline: var(--space-5);
	}
</style>
