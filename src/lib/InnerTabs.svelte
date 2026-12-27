<script lang="ts" generics="T extends string">
	import { number, tn } from './i18n/index.svelte';
	import type { Snippet } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';

	/**
	 * A section's sub-views — Phase 61B "Spec Sheet".
	 *
	 * Text tabs over a full-width hairline, the active one underlined in the section colour. They replace the
	 * pill segmented control with its sliding thumb: a segmented control says "pick a setting",
	 * and these are places. Since the rail lost its tree in this phase they are also the only way
	 * to a sub-view, so they must always read as navigation first.
	 *
	 * A tab may carry a figure ("APT 27"). `unavailable` lists views this machine cannot have —
	 * DNF on Ubuntu — and they are folded into a "not on this system" disclosure after the list
	 * instead of sitting among the real ones. Still reachable, because the view itself explains
	 * why it is empty, but never presented as if it were a peer of APT.
	 *
	 * Keyboard: the ARIA tabs pattern. Arrows move and select, Home/End jump, and the list itself
	 * is never a focus stop. The selected tab scrolls into view in `PageHeader`'s strip, which is
	 * what keeps arrow navigation usable at a narrow window.
	 *
	 * `end` is a control that acts on the list below — Cleaner's "Select all safe" (Phase 61D.3).
	 * It sits at the right end of the ruled row, on the tabs' line, rather than floating on a row
	 * of its own between the tabs and the list.
	 */
	interface Tab {
		id: T;
		label: string;
		/** A figure beside the label ("27", "4.5 GB"). It describes the tab; it never renames it. */
		count?: string;
		/** How a screen reader says the figure ("27 updates"); the figure itself when absent. */
		countLabel?: string;
	}

	interface Props {
		tabs: Tab[];
		active: T;
		onSelect: (id: T) => void;
		unavailable?: Tab[];
		unavailableLabel?: string;
		end?: Snippet;
	}

	const { tabs, active, onSelect, unavailable = [], unavailableLabel, end }: Props = $props();

	/** An unavailable view that is selected joins the list for as long as it is: you are there. */
	const shown = $derived(tabs.some((tab) => tab.id === active) ? tabs : [...tabs, ...unavailable.filter((tab) => tab.id === active)]);
	const folded = $derived(unavailable.filter((tab) => tab.id !== active));

	let buttons = $state<(HTMLButtonElement | null)[]>([]);
	let bar = $state({ left: 0, width: 0 });
	let measured = $state(false);
	let menuOpen = $state(false);
	let moreEl = $state<HTMLDivElement | null>(null);
	let triggerEl = $state<HTMLButtonElement | null>(null);
	let listEl = $state<HTMLUListElement | null>(null);
	const uid = $props.id();

	/** The menu closes the usual ways: Escape (focus back on the trigger), or a press elsewhere. */
	function onWindowPointerDown(event: PointerEvent) {
		if (menuOpen && moreEl && !moreEl.contains(event.target as Node)) menuOpen = false;
	}

	function onMenuKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !menuOpen) return;
		event.stopPropagation();
		menuOpen = false;
		triggerEl?.focus();
	}

	const activeIndex = $derived(Math.max(0, shown.findIndex((tab) => tab.id === active)));

	$effect(() => {
		void shown;
		const button = buttons[activeIndex];
		if (!button) return;
		bar = { left: button.offsetLeft, width: button.offsetWidth };
		measured = true;
		button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	/** Which ends of the strip have tabs out of sight: they fade there, so the cut reads as "more". */
	let stripEl = $state<HTMLDivElement | null>(null);
	let more = $state({ before: false, after: false });

	function measureStrip() {
		if (!stripEl) return;
		const { scrollLeft, clientWidth, scrollWidth } = stripEl;
		more = { before: scrollLeft > 1, after: scrollLeft + clientWidth < scrollWidth - 1 };
	}

	$effect(() => {
		void shown;
		if (!stripEl) return;
		measureStrip();
		if (typeof ResizeObserver === 'undefined') return;
		// A window made smaller must not leave the tab you are on out of sight.
		const observer = new ResizeObserver(() => {
			buttons[activeIndex]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
			measureStrip();
		});
		observer.observe(stripEl);
		return () => observer.disconnect();
	});

	/** Opening moves focus to the first entry, so the keyboard lands where the choices are. */
	$effect(() => {
		if (menuOpen) listEl?.querySelector('button')?.focus();
	});

	function onKeydown(event: KeyboardEvent) {
		let next: number | null = null;
		if (event.key === 'ArrowRight') next = (activeIndex + 1) % shown.length;
		else if (event.key === 'ArrowLeft') next = (activeIndex - 1 + shown.length) % shown.length;
		else if (event.key === 'Home') next = 0;
		else if (event.key === 'End') next = shown.length - 1;
		if (next === null) return;
		event.preventDefault();
		onSelect(shown[next].id);
		buttons[next]?.focus();
	}

	function chooseFolded(id: T) {
		menuOpen = false;
		onSelect(id);
	}
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

<div class="tabs">
	<div class="tablist" class:before={more.before} class:after={more.after} role="tablist" bind:this={stripEl} onscroll={measureStrip}>
		{#each shown as tab, index (tab.id)}
			<button
				bind:this={buttons[index]}
				type="button"
				role="tab"
				class="tab"
				class:active={active === tab.id}
				aria-selected={active === tab.id}
				tabindex={active === tab.id ? 0 : -1}
				aria-describedby={tab.count ? `${uid}-${tab.id}` : undefined}
				onclick={() => onSelect(tab.id)}
				onkeydown={onKeydown}
			>
				<span>{tab.label}</span>
				{#if tab.count}
					<span class="count" aria-hidden="true">{tab.count}</span>
					<span id="{uid}-{tab.id}" hidden>{tab.countLabel ?? tab.count}</span>
				{/if}
			</button>
		{/each}
		<span class="bar" class:measured style="transform: translateX({bar.left}px); width: {bar.width}px" aria-hidden="true"></span>
	</div>

	{#if folded.length > 0}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="more" bind:this={moreEl} onkeydown={onMenuKeydown}>
			<button
				bind:this={triggerEl}
				type="button"
				class="more-trigger"
				aria-expanded={menuOpen}
				aria-controls={menuOpen ? `${uid}-more` : undefined}
				onclick={() => (menuOpen = !menuOpen)}
			>
				{unavailableLabel ? `${number(folded.length)} ${unavailableLabel}` : tn(folded.length, '{n} not on this system|one', '{n} not on this system')}
				<ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
			</button>
			{#if menuOpen}
				<ul class="more-list overlay" id="{uid}-more" bind:this={listEl}>
					{#each folded as tab (tab.id)}
						<li><button type="button" onclick={() => chooseFolded(tab.id)}>{tab.label}</button></li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}

	{#if end}
		<div class="end">{@render end()}</div>
	{/if}
</div>

<style>
	.tabs {
		display: flex;
		align-items: stretch;
		justify-content: space-between;
		gap: var(--space-4);
		border-bottom: 1px solid var(--color-hairline);
	}

	/* The scroll strip (Phase 39D's job, moved here from PageHeader in 61B): a narrow window
	   scrolls the tabs rather than clipping the last one. Only the list scrolls — an `overflow`
	   on any ancestor would clip the "not on this system" menu, which drops below the strip. The
	   list reaches 1px over the hairline so the bar, inside the scroller, sits on the line instead
	   of being clipped above it. No visible scrollbar: wheel, trackpad and the arrow keys (which
	   scroll the selected tab into view) all still move it. */
	.tablist {
		position: relative;
		display: flex;
		gap: var(--space-5);
		min-width: 0;
		margin-bottom: -1px;
		overflow-x: auto;
		scrollbar-width: none;
	}

	.tablist::-webkit-scrollbar {
		display: none;
	}

	.tablist.before,
	.tablist.after {
		--fade-before: 0px;
		--fade-after: 0px;
		mask-image: linear-gradient(
			to right,
			transparent,
			black var(--fade-before),
			black calc(100% - var(--fade-after)),
			transparent
		);
	}

	.tablist.before {
		--fade-before: 2.5rem;
	}

	.tablist.after {
		--fade-after: 2.5rem;
	}

	/* Centred on the tab labels' line, clear of the hairline the active bar sits on. */
	.end {
		display: flex;
		align-items: center;
		flex-shrink: 0;
		margin-left: auto;
	}

	.tab {
		/* Gone to, it stands clear of the strip's fade, with the next one showing past it. */
		scroll-margin-inline: 3.5rem;
		display: inline-flex;
		align-items: baseline;
		gap: var(--space-2);
		height: var(--control-lg);
		padding: var(--space-2) 0 0;
		border: 0;
		background: transparent;
		color: var(--color-ink-muted);
		font: inherit;
		font-size: var(--text-base);
		font-weight: var(--font-weight-medium);
		white-space: nowrap;
		cursor: pointer;
		transition:
			color var(--motion-fast) var(--ease-standard),
			transform var(--motion-fast) var(--ease-standard);
	}

	/* The press the developer asked for in Phase 31D, kept on the text tab. The underline is a
	   sibling, so it holds still while the label gives. */
	.tab:active {
		transform: scale(0.92);
	}

	/* One weight in every state, so choosing a tab never nudges its neighbours: the ink and the
	   bar say which one is active. */
	.tab:hover,
	.tab.active {
		color: var(--color-ink);
	}

	.count {
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		font-weight: var(--font-weight-normal);
		color: var(--color-ink-faint);
	}

	.tab.active .count {
		color: var(--color-ink-muted);
	}

	.bar {
		position: absolute;
		left: 0;
		bottom: 0;
		height: 2px;
		border-radius: var(--radius-xs) var(--radius-xs) 0 0;
		background: var(--color-ink);
		opacity: 0;
	}

	.bar.measured {
		opacity: 1;
		transition:
			transform var(--motion-spring) var(--ease-spring),
			width var(--motion-spring) var(--ease-spring);
	}

	.more {
		position: relative;
		display: flex;
		align-items: center;
		flex-shrink: 0;
		margin-left: auto;
	}

	.more + .end {
		margin-left: 0;
	}

	.more-trigger {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-ink-faint);
		font: inherit;
		font-size: var(--text-sm);
		white-space: nowrap;
		cursor: pointer;
	}

	.more-trigger:hover {
		color: var(--color-ink);
	}

	.more-trigger :global(svg) {
		transition: transform var(--motion-base) var(--ease-standard);
	}

	.more-trigger[aria-expanded='true'] :global(svg) {
		transform: rotate(180deg);
	}

	.more-list {
		position: absolute;
		right: 0;
		top: 100%;
		z-index: var(--z-menu);
		min-width: 10rem;
		margin: var(--space-1) 0 0;
		padding: var(--space-1);
		list-style: none;
		/* Phase 61E: the overlay material, at a menu's smaller radius — the same as every menu. */
		border-radius: var(--radius-md);
	}

	.more-list button {
		width: 100%;
		padding: var(--space-2) var(--space-3);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-ink);
		font: inherit;
		font-size: var(--text-sm);
		text-align: left;
		cursor: pointer;
	}

	.more-list button:hover {
		background: color-mix(in srgb, var(--color-ink) 8%, transparent);
	}

	@media (prefers-reduced-motion: reduce) {
		.bar.measured,
		.more-trigger :global(svg),
		.tab {
			transition: none;
		}

		.tab:active {
			transform: none;
		}
	}
</style>
