<script lang="ts" module>
	export interface MachineFact {
		label: string;
		text: string;
		/** Text to compare or copy (a path, a version) after the sentence. */
		code?: string;
		action?: { label: string; disabled?: boolean; run: () => void };
	}
</script>

<script lang="ts">
	/**
	 * How this machine is set up, under the list that depends on it: one fact a line, its name on
	 * the left, and the verb that belongs to it on the right. Read after the list, never before.
	 */
	interface Props {
		title: string;
		facts: MachineFact[];
	}

	const { title, facts }: Props = $props();
</script>

<section class="facts bleed" aria-label={title}>
	<h2>{title}</h2>
	{#each facts as fact (fact.label)}
		<div class="fact">
			<span class="label">{fact.label}</span>
			<p>{fact.text}{#if fact.code}{' '}<code>{fact.code}</code>{/if}</p>
			{#if fact.action}
				<button type="button" class="btn btn-sm" disabled={fact.action.disabled} onclick={fact.action.run}>
					{fact.action.label}
				</button>
			{/if}
		</div>
	{/each}
</section>

<style>
	.facts {
		display: flex;
		flex-direction: column;
		padding: var(--space-4) var(--bleed) 0;
	}

	h2 {
		margin: 0 0 var(--space-2);
		font-size: var(--text-lg);
		font-weight: var(--font-weight-semibold);
		letter-spacing: var(--tracking-lg);
	}

	.fact {
		display: grid;
		grid-template-columns: 11rem minmax(0, 1fr) auto;
		align-items: baseline;
		column-gap: var(--space-5);
		padding-block: var(--space-2);
		min-height: var(--row-height);
		align-content: center;
	}

	.label {
		font-weight: var(--font-weight-medium);
	}

	p {
		margin: 0;
		max-width: 46rem;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	code {
		font-family: var(--font-data);
		overflow-wrap: anywhere;
		font-size: var(--text-xs);
		user-select: text;
	}
</style>
