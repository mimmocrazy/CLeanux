<script lang="ts" module>
	export interface RowMenuItem {
		label: string;
		run: () => void;
		disabled?: boolean;
		/** Beside the label: how many it acts on, or why it cannot be used now. */
		note?: string | number;
		title?: string;
		testId?: string;
		/** Already a button in the row, so it is only listed where the row has no room for it. */
		narrowOnly?: boolean;
	}
</script>

<script lang="ts">
	import { t } from './i18n/index.svelte';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import { tick } from 'svelte';

	/**
	 * What else can be done to one row, behind the three dots at its end.
	 *
	 * A table where every row spells out six verbs is a wall of verbs. The one or two that are
	 * used every day stay in the row; the rest are here, one press away and named in full.
	 */
	interface Props {
		/** What the menu acts on, for the accessible name: "More for shop-web". */
		label: string;
		items: RowMenuItem[];
	}

	const { label, items }: Props = $props();

	let open = $state(false);
	let up = $state(false);
	let trigger = $state<HTMLButtonElement | null>(null);
	let menu = $state<HTMLElement | null>(null);

	const entries = () =>
		[...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])].filter(
			(entry) => getComputedStyle(entry).display !== 'none'
		);

	async function show() {
		up = false;
		open = true;
		await tick();
		// The last rows of a page have no room under them, so their menu opens upwards.
		const box = menu?.getBoundingClientRect();
		up = box !== undefined && box.bottom > window.innerHeight - 16 && box.top - box.height > 0;
		entries()[0]?.focus({ preventScroll: true });
	}

	function hide(restoreFocus: boolean) {
		open = false;
		if (restoreFocus) trigger?.focus();
	}

	function keydown(event: KeyboardEvent) {
		const all = entries();
		const index = all.indexOf(document.activeElement as HTMLElement);
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const step = event.key === 'ArrowDown' ? 1 : -1;
			all[(index + step + all.length) % all.length]?.focus();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			hide(true);
		} else if (event.key === 'Tab') {
			hide(false);
		}
	}
</script>

<svelte:window
	onpointerdown={(event) => {
		if (!open) return;
		const target = event.target as Node;
		if (!menu?.contains(target) && !trigger?.contains(target)) hide(false);
	}}
/>

<span class="row-menu">
	<button
		type="button"
		class="btn btn-sm btn-icon btn-ghost"
		aria-label={t('More for {name}', { name: label })}
		aria-haspopup="menu"
		aria-expanded={open}
		bind:this={trigger}
		onclick={() => (open ? hide(true) : show())}
	>
		<Ellipsis size={16} strokeWidth={1.75} aria-hidden="true" />
	</button>
	{#if open}
		<div class="menu overlay" class:up role="menu" aria-label={t('More for {name}', { name: label })} tabindex="-1" bind:this={menu} onkeydown={keydown}>
			{#each items as item (item.label)}
				<button
					type="button"
					role="menuitem"
					class:narrow-only={item.narrowOnly}
					disabled={item.disabled}
					title={item.title}
					data-testid={item.testId}
					onclick={() => {
						hide(true);
						item.run();
					}}
				>
					{item.label}
					{#if item.note !== undefined}<span class="note">{item.note}</span>{/if}
				</button>
			{/each}
		</div>
	{/if}
</span>

<style>
	.row-menu {
		position: relative;
		display: inline-flex;
	}

	.menu {
		position: absolute;
		top: calc(100% + var(--space-1));
		right: 0;
		z-index: 20;
		display: flex;
		flex-direction: column;
		min-width: 13rem;
		padding: var(--space-1);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-overlay);
	}

	.menu.up {
		top: auto;
		bottom: calc(100% + var(--space-1));
	}

	.menu button {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-5);
		min-height: var(--control-sm);
		padding: 0 var(--space-3);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-ink);
		font-family: inherit;
		font-size: var(--text-sm);
		white-space: nowrap;
		cursor: pointer;
	}

	.menu button:hover,
	.menu button:focus-visible {
		background: color-mix(in srgb, var(--color-ink) 8%, transparent);
		outline: none;
	}

	.menu button:disabled {
		background: transparent;
		color: var(--color-ink-faint);
		cursor: default;
	}

	/* The width at which ContainerRow drops its own buttons: one list of verbs, never both. */
	@container stacks (min-width: 56.01rem) {
		.menu .narrow-only {
			display: none;
		}
	}

	.note {
		color: var(--color-ink-muted);
		font-variant-numeric: tabular-nums;
	}

	.menu button:disabled .note {
		color: inherit;
	}
</style>
