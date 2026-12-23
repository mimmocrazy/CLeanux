<script lang="ts">
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { windowChrome } from './stores/windowChrome.svelte';

	/**
	 * The window's own resize border, drawn by the app because nothing else will.
	 *
	 * `decorations: false` means no window manager frame, so the only resize this window had was
	 * the one tao synthesises for undecorated windows: a hit-test band of `scale_factor * 5` px
	 * on a GTK `button-press-event` (tao 0.35.3,
	 * `src/platform_impl/linux/event_loop.rs:495-555`). That has two problems, and the developer
	 * hit both. The band is ~5 logical pixels, which is why grabbing an edge felt like hunting
	 * for the exact pixel. And the press only reaches tao if nothing inside the webview consumed
	 * it first — so the left and right edges worked (bare canvas: the rail's margin, the content
	 * column's padding) while the top edge started a *move* instead (`data-tauri-drag-region`)
	 * and the bottom edge and all four corners did nothing at all, because they land inside
	 * `.content`, a scroll container that swallows the press.
	 *
	 * These handles sit above everything in the app, so nothing can swallow anything, and they
	 * are `--window-inset + 2px` thick — a little over twice tao's band, and they occupy the
	 * transparent margin the shadow lives in rather than stealing pixels from the interface.
	 *
	 * Not rendered while maximised: the margin is zero there, and a window manager will not
	 * resize a maximised window regardless.
	 *
	 * `aria-hidden`, no keyboard path, no focus: these are pointer affordances standing in for a
	 * window frame. Resizing without a pointer is the window manager's own keyboard shortcuts,
	 * which this app neither has nor should intercept.
	 */

	/** The subset of Tauri's `ResizeDirection` union we use — the type itself is not exported. */
	type Direction =
		| 'North'
		| 'South'
		| 'East'
		| 'West'
		| 'NorthWest'
		| 'NorthEast'
		| 'SouthWest'
		| 'SouthEast';

	const HANDLES: ReadonlyArray<{ direction: Direction; slot: string }> = [
		{ direction: 'North', slot: 'n' },
		{ direction: 'South', slot: 's' },
		{ direction: 'West', slot: 'w' },
		{ direction: 'East', slot: 'e' },
		{ direction: 'NorthWest', slot: 'nw' },
		{ direction: 'NorthEast', slot: 'ne' },
		{ direction: 'SouthWest', slot: 'sw' },
		{ direction: 'SouthEast', slot: 'se' }
	];

	function grab(event: MouseEvent, direction: Direction) {
		// Primary button only: a right-click near the edge is a context menu, not a resize.
		if (event.button !== 0) return;

		// Without this the press also begins a text selection or a drag-region move underneath.
		event.preventDefault();

		try {
			void getCurrentWindow()
				.startResizeDragging(direction)
				.catch(() => {
					// The window manager refused. Nothing to tell the user: the window simply
					// does not move, which is what they already see.
				});
		} catch {
			// `getCurrentWindow()` throws outside a Tauri window — tests, a browser.
		}
	}
</script>

{#if !windowChrome.maximized}
	{#each HANDLES as handle (handle.direction)}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="handle {handle.slot}"
			data-resize={handle.direction}
			aria-hidden="true"
			onmousedown={(event) => grab(event, handle.direction)}
		></div>
	{/each}
{/if}

<style>
	.handle {
		position: fixed;
		/* Above the boot loader's 99999 too: the window is resizable while it is still starting,
		   and a handle that only works once the app has painted is a handle that fails exactly
		   when the app is slowest. */
		z-index: 100000;
		/* A little over twice tao's 5px band, and it lives in the transparent margin rather than
		   over the interface — so a wider grab area costs the layout nothing. */
		--thickness: calc(var(--window-inset) + 2px);
		--corner: calc(var(--window-inset) + 8px);
	}

	.n,
	.s {
		left: 0;
		right: 0;
		height: var(--thickness);
		cursor: ns-resize;
	}

	.n {
		top: 0;
	}

	.s {
		bottom: 0;
	}

	.w,
	.e {
		top: 0;
		bottom: 0;
		width: var(--thickness);
		cursor: ew-resize;
	}

	.w {
		left: 0;
	}

	.e {
		right: 0;
	}

	/* Corners overlap the edges they meet and have to win, or the outer few pixels of every
	   corner would resize in one axis only — which is the behaviour being fixed here. */
	.nw,
	.ne,
	.sw,
	.se {
		z-index: 100001;
		width: var(--corner);
		height: var(--corner);
	}

	.nw {
		top: 0;
		left: 0;
		cursor: nwse-resize;
	}

	.ne {
		top: 0;
		right: 0;
		cursor: nesw-resize;
	}

	.sw {
		bottom: 0;
		left: 0;
		cursor: nesw-resize;
	}

	.se {
		bottom: 0;
		right: 0;
		cursor: nwse-resize;
	}
</style>
