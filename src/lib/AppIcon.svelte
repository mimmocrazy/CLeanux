<script lang="ts">
	/**
	 * An application's icon, or an honest stand-in for it.
	 *
	 * Two screens name the same applications from two directions — the Applications tab from
	 * `/proc` by way of the desktop index, the Startup tab from `~/.config/autostart` — and
	 * both resolve `Icon=` through the same backend cache. This is the one place that decides
	 * what to draw when the resolution came back empty.
	 *
	 * **The fallback is a monogram, never a generic application glyph.** A gear or a window
	 * outline would say "this is some application"; the initial says "this is Nextcloud and we
	 * have no picture of it", and only the second one is true. The colour is derived from a
	 * stable key rather than picked at random, so the same application lands on the same colour
	 * on every refresh and the eye can use it to find a row again.
	 *
	 * Decorative in both branches: the name is always beside it in text, so announcing the icon
	 * would make a screen reader say everything twice.
	 */
	interface Props {
		/** The resolved inline image, or `null` when nothing was found. */
		src?: string | null;
		/** The application name. Its first character becomes the monogram. */
		name: string;
		/** What the colour is derived from. Defaults to the name; pass an id where one exists. */
		colorKey?: string;
		/** Edge length in pixels. The rail of a dense row wants less than a card does. */
		size?: number;
	}

	const { src = null, name, colorKey, size = 32 }: Props = $props();

	/** A picture that turned out unreadable: the monogram is better than a broken image. */
	let unreadable = $state<string | null>(null);

	// A curated palette rather than a random hue: picked so every colour reads clearly against
	// the dark background and none of them clash with the red destructive states.
	const PALETTE = [
		'#5B8DEF',
		'#2FB8AC',
		'#4CAF7A',
		'#F0A202',
		'#E8672B',
		'#E5484D',
		'#D6409F',
		'#8E5CE8',
		'#5C6BC0',
		'#A97155'
	];

	/** Deterministic so the same application gets the same colour on every refresh. */
	function color(key: string): string {
		let hash = 0;
		for (let i = 0; i < key.length; i++) {
			hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
		}
		return PALETTE[hash % PALETTE.length];
	}

	const initial = $derived(name.trim().charAt(0).toLocaleUpperCase() || '?');
	const tint = $derived(color(colorKey ?? name));
</script>

{#if src && src !== unreadable}
	<img
		class="app-icon"
		{src}
		alt=""
		style:width="{size}px"
		style:height="{size}px"
		onerror={() => (unreadable = src)}
	/>
{:else}
	<span
		class="app-icon initial"
		style:width="{size}px"
		style:height="{size}px"
		style:font-size="{size * 0.44}px"
		style:background-color="color-mix(in srgb, {tint} 22%, var(--color-surface-2))"
		style:color={tint}
		aria-hidden="true">{initial}</span
	>
{/if}

<style>
	.app-icon {
		flex-shrink: 0;
		object-fit: contain;
	}

	/*
	 * Phase 61D: a theme's dark monochrome icon (a black clock, a black terminal) vanished on the
	 * night canvas. A hairline edge in the ink colour, night only, outlines its silhouette; on a
	 * colourful icon it is too thin to see. `light-dark()` follows the root's `color-scheme`, and
	 * a webview without it drops the whole declaration — which is the old look, not a broken one.
	 */
	img.app-icon {
		filter: drop-shadow(
			0 0 0.5px light-dark(transparent, color-mix(in srgb, var(--color-ink) 55%, transparent))
		);
	}

	/*
	 * A matte chip carrying a coloured letter, not a saturated tile.
	 *
	 * The first draft filled the square with the hue at full strength and needed a hairline to
	 * stop it bleeding into the row — a ring, which is what the Step-Not-Ring rule exists to
	 * avoid. Tinting the *ground* instead and putting the full-strength hue in the glyph gives
	 * the same per-application recognisability, sits inside the Dark Matte world rather than on
	 * top of it, and needs no edge treatment at all. Both colours are computed per application,
	 * so they arrive as inline styles rather than from this block.
	 */
	.initial {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-md);
		font-weight: 600;
		line-height: 1;
	}
</style>
