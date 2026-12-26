<script lang="ts" generics="T extends string">
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { scale } from 'svelte/transition';
	import { easeStandard } from './motion';
	import { keyed } from './keyed';

	/**
	 * A select that does not look like it came from GTK.
	 *
	 * There was exactly one native `<select>` left in the app (`DiskView`'s folder picker) and
	 * it rendered as the desktop's own widget: a different corner radius, a different focus
	 * ring, a different font, sitting beside controls that had all been styled. One is enough
	 * to break the illusion.
	 *
	 * **Replacing a native control means owning everything it gave you for free.** The full
	 * keyboard contract is the price of admission, not a follow-up: Enter/Space/Arrow to open,
	 * arrows to move, Home/End to jump, Escape to close without choosing, type-ahead to jump by
	 * first letters, and focus restored to the trigger on close. `aria-activedescendant` rather
	 * than roving focus, so the listbox keeps the focus ring while the reader announces the
	 * option under the cursor.
	 */
	interface Props {
		value: T;
		options: { value: T; label: string }[];
		ariaLabel: string;
		disabled?: boolean;
		onChange: (value: T) => void;
	}

	const { value, options, ariaLabel, disabled = false, onChange }: Props = $props();

	let open = $state(false);
	let cursor = $state(0);
	let trigger = $state<HTMLButtonElement | null>(null);
	let list = $state<HTMLUListElement | null>(null);

	/** Type-ahead buffer: consecutive keystrokes compose, a pause starts a new search. */
	let typed = '';
	let typedAt = 0;

	const id = `select-${Math.random().toString(36).slice(2, 9)}`;
	const selectedIndex = $derived(Math.max(0, options.findIndex((option) => option.value === value)));
	const label = $derived(options[selectedIndex]?.label ?? '');

	function openList() {
		if (disabled) return;
		cursor = selectedIndex;
		open = true;
	}

	function closeList(restoreFocus = true) {
		open = false;
		if (restoreFocus) trigger?.focus();
	}

	function choose(index: number) {
		const option = options[index];
		if (!option) return;
		onChange(option.value);
		closeList();
	}

	function move(delta: number) {
		if (options.length === 0) return;
		cursor = Math.min(options.length - 1, Math.max(0, cursor + delta));
	}

	function typeAhead(key: string) {
		const now = Date.now();
		typed = now - typedAt > 700 ? key : typed + key;
		typedAt = now;

		const found = options.findIndex((option) =>
			option.label.toLowerCase().startsWith(typed.toLowerCase())
		);
		if (found !== -1) cursor = found;
	}

	function onTriggerKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			openList();
		}
	}

	function onListKeydown(event: KeyboardEvent) {
		switch (event.key) {
			case 'ArrowDown':
				event.preventDefault();
				move(1);
				break;
			case 'ArrowUp':
				event.preventDefault();
				move(-1);
				break;
			case 'Home':
				event.preventDefault();
				cursor = 0;
				break;
			case 'End':
				event.preventDefault();
				cursor = options.length - 1;
				break;
			case 'Enter':
			case ' ':
				event.preventDefault();
				choose(cursor);
				break;
			case 'Escape':
				event.preventDefault();
				// Closes without choosing: leaving is not the same as picking whatever the
				// cursor happened to be resting on.
				closeList();
				break;
			case 'Tab':
				closeList(false);
				break;
			default:
				if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
					typeAhead(event.key);
				}
		}
	}

	// Focus the listbox as soon as it exists, so the keyboard contract starts at "open".
	$effect(() => {
		if (open) list?.focus();
	});
</script>

<svelte:window
	onpointerdown={(event) => {
		if (!open) return;
		const target = event.target as Node;
		if (!list?.contains(target) && !trigger?.contains(target)) closeList(false);
	}}
/>

<div class="select">
	<button
		bind:this={trigger}
		type="button"
		class="trigger"
		role="combobox"
		aria-label={ariaLabel}
		aria-expanded={open}
		aria-controls={id}
		aria-haspopup="listbox"
		{disabled}
		onclick={() => (open ? closeList(false) : openList())}
		onkeydown={onTriggerKeydown}
	>
		<span class="value">{label}</span>
		<ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
	</button>

	{#if open}
		<ul
			bind:this={list}
			{id}
			class="listbox overlay"
			role="listbox"
			tabindex="-1"
			aria-label={ariaLabel}
			aria-activedescendant={`${id}-${cursor}`}
			onkeydown={onListKeydown}
			transition:scale={{ duration: 140, start: 0.95, easing: easeStandard }}
		>
			{#each keyed(options, (option) => option.value) as { key, item: option }, index (key)}
				<!--
					The listbox owns the keyboard, which is the ARIA listbox pattern rather than a
					shortcut: options are not focus stops, the `<ul>` keeps the focus and
					`aria-activedescendant` names the one under the cursor. Giving each option its
					own key handler would mean each one had to be focusable, which is the pattern
					this deliberately is not.
				-->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<li
					id={`${id}-${index}`}
					role="option"
					class="option"
					class:cursor={index === cursor}
					aria-selected={option.value === value}
					onclick={() => choose(index)}
					onmousemove={() => (cursor = index)}
				>
					<span class="option-label">{option.label}</span>
					{#if option.value === value}
						<Check size={13} strokeWidth={2} aria-hidden="true" />
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.select {
		position: relative;
		display: inline-flex;
		/* Wide enough that the trigger does not resize as the choice changes, capped so a long
		   value ellipsises inside the control instead of stretching the row it sits in. */
		min-width: 9rem;
		max-width: 100%;
	}

	.trigger {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		width: 100%;
		min-width: 0;
		height: 1.875rem;
		padding: 0 var(--space-2);
		border: 1px solid var(--color-hairline);
		border-radius: var(--radius-md);
		background: var(--color-surface-1);
		color: var(--color-ink);
		font: inherit;
		font-size: var(--text-xs);
		cursor: pointer;
		transition: border-color var(--motion-fast) var(--ease-standard);
	}

	.trigger:hover:not(:disabled) {
		border-color: color-mix(in srgb, var(--color-hairline) 40%, var(--color-ink) 60%);
	}

	.trigger:focus-visible {
		outline: 2px solid var(--color-ink-muted);
		outline-offset: 2px;
	}

	.trigger:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.value {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.listbox {
		position: absolute;
		top: calc(100% + var(--space-1));
		left: 0;
		z-index: 20;
		min-width: 100%;
		max-height: 15rem;
		overflow-y: auto;
		margin: 0;
		padding: var(--space-1);
		list-style: none;
		/* Phase 61E: the overlay material, at a menu's smaller radius — the same as the row menu. */
		border-radius: var(--radius-md);
		/* Anchors the open/close transition to the trigger's top-left corner (Phase 24G),
		   matching the listbox's own position: it materializes from where it's tethered,
		   rather than growing from its own center. */
		transform-origin: top left;
	}

	.listbox:focus {
		outline: none;
	}

	.option {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-1) var(--space-2);
		border-radius: var(--radius-sm);
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		white-space: nowrap;
		cursor: pointer;
	}

	/* One highlight, driven by the cursor — whether the cursor got there by keyboard or by
	   pointer. Two different highlights for "hovered" and "focused" is how a listbox ends up
	   showing two selections at once. */
	.option.cursor {
		background: color-mix(in srgb, var(--color-ink) 8%, transparent);
		color: var(--color-ink);
	}

	.option[aria-selected='true'] {
		color: var(--color-ink);
	}

	@media (prefers-reduced-motion: reduce) {
		.trigger {
			transition: none;
		}
	}
</style>
