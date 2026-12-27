<script module lang="ts">
	/** A live figure beside a rail row: the value shown, and how a screen reader says it. */
	export interface RailFigure {
		value: string;
		label: string;
	}
</script>

<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { onMount } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import Monitor from '@lucide/svelte/icons/monitor';
	import Moon from '@lucide/svelte/icons/moon';
	import Sun from '@lucide/svelte/icons/sun';
	import BrandMark from './BrandMark.svelte';
	import { appearance } from './stores/appearance.svelte';
	import type { TabId } from './types';
	import { SECTIONS, SETTINGS } from './sections';
	import { Spring, onFrame, reducedMotion } from './spring';

	/**
	 * The sidebar — Phase 61B "Spec Sheet".
	 *
	 * A floating sheet inside the shell gutter — the island Phase 31P made it, kept — with its own
	 * radius, a hairline and a short raised shadow, so it reads as an object resting on the window
	 * rather than as the window's edge. The shell owns its left and bottom gap (`.app-shell-clip`
	 * padding); the top is this rail's own margin, because the brand block is a drag region and
	 * shell padding would make it inert.
	 *
	 * Seven flat rows. The tree of sub-views it carried since Phase 31 is gone — the same fourteen
	 * destinations were already the page's own tabs, and two navigations for one set of places is
	 * one too many.
	 *
	 * Phase 64: the rail is monochrome. Seven coloured glyphs competed with the one thing on a
	 * screen that colour is for — its data — so a row now says "you are here" with ink and a
	 * neutral pill, not with a hue. Labels keep one weight in every state, so a row never changes
	 * width under the pointer; only their ink steps up.
	 *
	 * Two layers sit behind the rows: the active pill and a hover veil. Rows are one fixed height,
	 * so a layer's place is arithmetic (`--at`, a row index), never a measurement. The pill rides
	 * a spring and stretches with its speed; changing your mind halfway turns it around rather
	 * than starting it over. Under reduced motion both jump.
	 *
	 * A row may carry a live figure ("27" updates, "4.2 GB" to free). The rail never asks for one:
	 * `App.svelte` passes what the shared scan stores already hold (`railFigures.ts`), and a
	 * section nobody has scanned shows nothing — a blank, never a guess and never a zero. The
	 * figure is the row's accessible *description*, not part of its name: a name that changed
	 * with every scan would break voice control ("click Cleaner") and every lookup by name.
	 *
	 * Below `62rem` of viewport width the rail collapses to its icons. The collapse is CSS; the
	 * same threshold is read here (`COLLAPSE_QUERY`) only to hang a `title` tooltip on each row
	 * while its label is hidden. `aria-label` is set in both states, so a drift between the two
	 * thresholds can never leave unnamed buttons (`tests/phase-61b/NavRail.test.ts` pins them).
	 */
	interface Props {
		tab: TabId;
		onSelect: (tab: TabId) => void;
		figures?: Partial<Record<TabId, RailFigure>>;
	}

	const { tab, onSelect, figures = {} }: Props = $props();
	const uid = $props.id();

	const COLLAPSE_QUERY = 'max-width: 62rem';
	const collapsed = new MediaQuery(COLLAPSE_QUERY);

	const appearanceNames = $derived({ system: t('System'), light: t('Light'), dark: t('Dark') });

	const activeIndex = $derived(SECTIONS.findIndex((item) => item.id === tab));
	let hovered = $state<number | null>(null);
	/** Where the veil last stood, so it fades out in place instead of sliding home. */
	let veilAt = $state(0);
	/** False on the first row the pointer enters: the veil appears there, it does not fly in. */
	let glide = $state(false);

	let marker = $state<HTMLElement | null>(null);
	const place = new Spring(0, 0.36, 0.82);
	let away = false;

	function paint() {
		if (!marker || !place.moving) {
			// At rest the stylesheet's own arithmetic is exact, zoom changes included.
			if (marker?.style.transform) marker.style.transform = '';
			return;
		}
		const stretch = 1 + Math.min(0.22, Math.abs(place.v) / 130);
		marker.style.transform = `translateY(calc(${place.x} * (var(--row) + var(--row-gap)))) scaleY(${stretch})`;
	}

	onMount(() => {
		place.jump(activeIndex);
		const off = onFrame(paint);
		return () => {
			off();
			place.stop();
		};
	});

	$effect(() => {
		// On Settings the pill is gone; from there it appears on the row chosen, it does not fly in.
		if (activeIndex < 0) return void (away = true);
		if (reducedMotion()) place.jump(activeIndex);
		else if (away) place.jump(activeIndex);
		else place.go(activeIndex);
		away = false;
		paint();
	});

	function hover(index: number) {
		glide = hovered !== null;
		hovered = index;
		veilAt = index;
	}
</script>

<nav class="rail" aria-label={t('Sections')}>
	<div class="rail-brand" data-tauri-drag-region>
		<BrandMark height={40} />
		<span class="brand-name">CLeanux</span>
	</div>

	<ul class="rail-nav" onpointerleave={() => (hovered = null)}>
		{#if activeIndex >= 0}
			<li class="marker" bind:this={marker} style:--at={activeIndex} aria-hidden="true"></li>
		{/if}
		<li
			class="veil"
			class:shown={hovered !== null && hovered !== activeIndex}
			class:glide
			style:--at={veilAt}
			aria-hidden="true"
		></li>
		{#each SECTIONS as item, index (item.id)}
			{@const figure = figures[item.id]}
			<li>
				<button
					type="button"
					class="rail-item"
					class:active={tab === item.id}
					aria-current={tab === item.id ? 'page' : undefined}
					aria-label={item.label}
					aria-describedby={figure ? `${uid}-${item.id}` : undefined}
					title={collapsed.current ? item.label : undefined}
					onclick={() => onSelect(item.id)}
					onpointerenter={() => hover(index)}
				>
					<span class="rail-icon" aria-hidden="true">
						<item.icon size={16} strokeWidth={1.75} />
					</span>
					<span class="label">{item.label}</span>
					{#if figure}
						<span class="figure" aria-hidden="true">{figure.value}</span>
						<span id="{uid}-{item.id}" hidden>{figure.label}</span>
					{/if}
				</button>
			</li>
		{/each}
	</ul>

	<!-- Phase 75: Settings, a row like the seven above and apart from them.
	     Phase 61D.1: the appearance switch. One quiet control that cycles System → Light → Dark
	     and says which one is on; the full name is its label, so a screen reader hears the state. -->
	<div class="rail-foot">
		<button
			type="button"
			class="rail-item settings"
			class:active={tab === SETTINGS.id}
			aria-current={tab === SETTINGS.id ? 'page' : undefined}
			aria-label={SETTINGS.label}
			title={collapsed.current ? SETTINGS.label : undefined}
			onclick={() => onSelect(SETTINGS.id)}
		>
			<span class="rail-icon" aria-hidden="true">
				<SETTINGS.icon size={16} strokeWidth={1.75} />
			</span>
			<span class="label">{SETTINGS.label}</span>
		</button>
		<button
			type="button"
			class="appearance"
			aria-label={t('Appearance: {name}', { name: appearanceNames[appearance.current] })}
			title={t('Appearance: {name}', { name: appearanceNames[appearance.current] })}
			onclick={() => appearance.cycle()}
		>
			{#if appearance.current === 'light'}
				<Sun size={16} strokeWidth={1.75} aria-hidden="true" />
			{:else if appearance.current === 'dark'}
				<Moon size={16} strokeWidth={1.75} aria-hidden="true" />
			{:else}
				<Monitor size={16} strokeWidth={1.75} aria-hidden="true" />
			{/if}
		</button>
	</div>
</nav>

<style>
	.rail {
		display: flex;
		flex-direction: column;
		width: var(--rail-width);
		flex-shrink: 0;
		margin-top: var(--shell-gutter);
		background: var(--color-surface-1);
		border: 1px solid var(--color-hairline);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-raised);
	}

	/* Phase 64: the logo and the name are one thing, at the head of the rail's own island. The
	   penguin starts on the glyphs' line. */
	.rail-brand {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-shrink: 0;
		padding: var(--space-5) var(--space-4) var(--space-4);
	}

	/* The whole block moves the window, the logo and the name included. */
	.rail-brand > :global(*) {
		pointer-events: none;
	}

	.brand-name {
		font-family: var(--font-display);
		font-size: var(--text-lg);
		font-weight: var(--font-weight-bold);
		letter-spacing: var(--tracking-xl);
		color: var(--color-ink);
	}

	/* One step is one row plus the gap under it: the layers' offset is `--at` steps. */
	.rail-nav {
		--row: var(--control-md);
		--row-gap: 2px;
		position: relative;
		display: flex;
		flex-direction: column;
		gap: var(--row-gap);
		margin: 0;
		padding: 0 var(--space-2) var(--space-3);
		list-style: none;
	}

	.marker,
	.veil {
		position: absolute;
		top: 0;
		inset-inline: var(--space-2);
		height: var(--row);
		border-radius: var(--radius-md);
		transform: translateY(calc(var(--at) * (var(--row) + var(--row-gap))));
		pointer-events: none;
	}

	.marker {
		background: color-mix(in srgb, var(--color-ink) 11%, transparent);
	}

	.veil {
		background: color-mix(in srgb, var(--color-ink) 6%, transparent);
		opacity: 0;
		transition: opacity var(--motion-base) var(--ease-standard);
	}

	.veil.shown {
		opacity: 1;
		transition-duration: var(--motion-fast);
	}

	.veil.glide {
		transition:
			opacity var(--motion-fast) var(--ease-standard),
			transform var(--motion-base) var(--ease-standard);
	}

	/* Above the two layers. Labels keep weight 500 in every state: only their ink moves. */
	.rail-item {
		position: relative;
		display: grid;
		grid-template-columns: var(--icon-md) 1fr auto;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		height: var(--row);
		padding: 0 var(--space-3);
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--color-ink-muted);
		font: inherit;
		/* Phase 61D.1: the body size, not a step below it — at 13px the rail read as a footnote
		   beside 14px content. */
		font-size: var(--text-base);
		font-weight: var(--font-weight-medium);
		letter-spacing: var(--tracking-base);
		text-align: left;
		cursor: pointer;
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.rail-item:hover,
	.rail-item.active {
		color: var(--color-ink);
	}

	.rail-icon {
		display: flex;
		transition: transform var(--motion-spring) var(--ease-spring);
	}

	.rail-item:active .rail-icon {
		transform: scale(0.88);
	}

	.label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* A count beside a name, not a column of data: the UI face with tabular digits, which sits on
	   the label's baseline where the mono face looked like a terminal pasted into the rail. */
	.figure {
		font-size: var(--text-sm);
		color: var(--color-ink-faint);
		font-variant-numeric: tabular-nums;
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.rail-item:hover .figure,
	.rail-item.active .figure {
		color: var(--color-ink-muted);
	}

	.rail-foot {
		--row: var(--control-md);
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin: auto 0 0;
		padding: var(--space-3) var(--space-2);
	}

	.settings {
		flex: 1;
		min-width: 0;
		transition:
			background-color var(--motion-fast) var(--ease-standard),
			color var(--motion-fast) var(--ease-standard);
	}

	.settings:hover {
		background: color-mix(in srgb, var(--color-ink) 6%, transparent);
	}

	.settings.active {
		background: color-mix(in srgb, var(--color-ink) 11%, transparent);
	}

	.appearance {
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: var(--control-sm);
		height: var(--control-sm);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-ink-faint);
		cursor: pointer;
		transition:
			background-color var(--motion-fast) var(--ease-standard),
			color var(--motion-fast) var(--ease-standard);
	}

	.appearance:hover {
		background: color-mix(in srgb, var(--color-ink) 8%, transparent);
		color: var(--color-ink);
	}

	@media (max-width: 62rem) {
		.rail {
			width: var(--rail-width-collapsed);
		}

		.rail-brand {
			justify-content: center;
			padding-inline: 0;
		}

		/* The penguin is the name when there is no room for the name. */
		.brand-name {
			display: none;
		}

		.rail-nav {
			padding-inline: var(--space-1);
		}

		.marker,
		.veil {
			inset-inline: var(--space-1);
		}

		.rail-item {
			grid-template-columns: var(--icon-md);
			justify-content: center;
			padding: 0;
		}

		.label,
		.figure {
			display: none;
		}

		.rail-foot {
			flex-direction: column;
			padding-inline: var(--space-1);
		}

		.settings {
			flex: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.rail-item,
		.settings,
		.rail-icon,
		.figure,
		.appearance,
		.veil,
		.veil.glide {
			transition: none;
		}

		.rail-item:active .rail-icon {
			transform: none;
		}
	}
</style>
