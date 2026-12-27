<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import Minus from '@lucide/svelte/icons/minus';
	import Square from '@lucide/svelte/icons/square';
	import Copy from '@lucide/svelte/icons/copy';
	import X from '@lucide/svelte/icons/x';
	import { windowChrome } from './stores/windowChrome.svelte';

	const win = getCurrentWindow();

	/* Phase 39B: `maximized` is read from the shared store rather than tracked here.
	   This bar used to own a private `onResized` listener for its own icon, but the fact is no
	   longer private — the window's corner radius, its shadow and its resize handles all read it
	   too, and two listeners for one fact are two chances to disagree by a frame. `App.svelte`
	   starts the single listener; see `stores/windowChrome.svelte.ts`. */

	async function minimize() {
		await win.minimize();
	}

	async function close() {
		await win.close();
	}
</script>

<!--
	The window controls, and the drag strip they sit on.

	Phase 19B moved the app name out of here and into the rail's brand block, so this bar no
	longer spans the window: it lives in the content column, to the right of a sidebar that
	now reaches the top edge. What is left is deliberately almost nothing — three controls at
	the top-right and empty draggable space. A strip that repeats the name already showing in
	the corner beside it is a strip earning its height twice.
-->
<div class="titlebar" data-tauri-drag-region>
	<!-- The band above the column's own top margin: nothing else covers it, so it keeps the
	     pointer and stays a drag region (Phase 39B) now that the strip lets clicks through. -->
	<div class="top-edge" data-tauri-drag-region aria-hidden="true"></div>
	<div class="controls">
		<button type="button" class="control control-minimize" aria-label={t('Minimize')} onclick={minimize}>
			<Minus size={16} strokeWidth={1.75} aria-hidden="true" />
		</button>
		<button
			type="button"
			class="control control-maximize"
			aria-label={windowChrome.maximized ? t('Restore') : t('Maximize')}
			onclick={() => windowChrome.toggleMaximize()}
		>
			{#if windowChrome.maximized}
				<Copy size={14} strokeWidth={1.75} aria-hidden="true" />
			{:else}
				<Square size={14} strokeWidth={1.75} aria-hidden="true" />
			{/if}
		</button>
		<button type="button" class="control control-close" aria-label={t('Close')} onclick={close}>
			<X size={16} strokeWidth={1.75} aria-hidden="true" />
		</button>
	</div>
</div>

<style>
	/* An overlay in the window's own top-right corner, across the content column. It reaches one
	   gutter past the column on the top and on the right (the shell's perimeter), then comes back in
	   by half of one: the button is wider than its glyph by the same half on every side, so the
	   glyphs end up one gutter in from both edges, on the line the rail's card starts on. The strip
	   still reaches the window's top edge, which keeps it a drag region there (Phase 39B). Above the
	   header in the stack, because closing the window must never lose to content drawn under it. */
	.titlebar {
		position: absolute;
		top: calc(-1 * var(--shell-gutter));
		left: 0;
		right: calc(-1 * var(--shell-gutter));
		z-index: var(--z-raised);
		display: flex;
		align-items: center;
		justify-content: flex-end;
		height: calc(var(--control-sm) + var(--shell-gutter));
		padding: 0 calc(var(--shell-gutter) / 2);
		background: transparent;
		/* Phase 61D.1: since 61D the header's actions sit on the controls' baseline, inside this
		   strip, and a strip that took the pointer swallowed every click on the header's Refresh.
		   Only the controls take the pointer now; the header beneath is a drag region itself, so
		   the window still moves from anywhere along the top. */
		pointer-events: none;
	}

	.top-edge {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		height: var(--shell-gutter);
		pointer-events: auto;
	}
	.controls {
		/* Positioned, or the top edge above would lie over the buttons and take their clicks. */
		position: relative;
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}

	/* Thin ghost controls: no fill at rest, and colour only at the moment the pointer is on one —
	   the traffic light the developer asked for in Phase 40 round 8 (amber, green, red), never a
	   permanent dot. Glyphs flip to the canvas so they read on the fill in both schemes. */
	.control {
		display: flex;
		align-items: center;
		justify-content: center;
		width: var(--control-sm);
		height: var(--control-sm);
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-ink-faint);
		cursor: pointer;
		transition:
			background-color var(--motion-fast) var(--ease-standard),
			color var(--motion-fast) var(--ease-standard);
	}

	.control:hover {
		background: color-mix(in srgb, var(--color-ink) 8%, transparent);
		color: var(--color-ink);
	}

	.control-minimize:hover {
		background: var(--color-check-text);
		color: var(--color-canvas);
	}

	.control-maximize:hover {
		background: var(--color-safe-text);
		color: var(--color-canvas);
	}

	.control-close:hover {
		background: var(--color-danger);
		color: var(--color-on-danger);
	}

	@media (prefers-reduced-motion: reduce) {
		.control {
			transition: none;
		}
	}
</style>
