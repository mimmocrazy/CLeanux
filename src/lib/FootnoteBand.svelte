<script module lang="ts">
	export interface Footnote {
		/** The marker the figure carries: "1", "2". */
		mark: string;
		text: string;
	}
</script>

<script lang="ts">
	import { t } from './i18n/index.svelte';
	/**
	 * Phase 61B — the notes at the foot of a page.
	 *
	 * A figure that is partial ("143 of 416 measured") carries a marker, and what it means is set
	 * here, once, at the bottom — in place of the stacked banners that used to explain each
	 * limitation above the content it qualified. The transparency stays; the shouting goes.
	 * Notes with no marker at all start where the page's text does.
	 */
	interface Props {
		notes: Footnote[];
	}

	const { notes }: Props = $props();

	const marked = $derived(notes.some((note) => note.mark !== ''));
</script>

{#if notes.length > 0}
	<aside aria-label={t('Notes')}>
		<ol class:marked>
			{#each notes as note (note.text)}
				<li>
					{#if marked}<span class="mark" aria-hidden="true">{note.mark}</span>{/if}
					<span>{note.text}</span>
				</li>
			{/each}
		</ol>
	</aside>
{/if}

<style>
	ol {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		font-size: var(--text-xs);
		line-height: var(--leading-normal);
		color: var(--color-ink-muted);
		max-width: 80ch;
	}

	.marked li {
		display: grid;
		grid-template-columns: var(--space-4) 1fr;
	}

	.mark {
		font-family: var(--font-data);
		color: var(--color-ink-faint);
	}
</style>
