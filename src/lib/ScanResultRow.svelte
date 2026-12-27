<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { Snippet } from 'svelte';
	import Badge from './Badge.svelte';
	import Checkbox from './Checkbox.svelte';
	import { formatBytes } from './format';
	import { keyed } from './keyed';

	/**
	 * Shared row for every cleanup-adjacent list (dpkg residuals, Docker volumes/images,
	 * Flatpak unused runtimes, snap old revisions, cache/trash/apt-archive items): one
	 * checkbox + identity + size + optional Safe/Check-First classification layout instead
	 * of five near-identical hand-rolled ones.
	 *
	 * `badge` is deliberately optional and never defaulted — a caller only passes it when a
	 * real, already-computed signal backs the classification (see docs/phases/phase-17d.md
	 * for the per-screen mapping). A row with no badge is not a bug; it means the screen has
	 * no honest signal to show one.
	 *
	 * **A row, not a card.** Until 19E each of these drew its own border and radius, so a list
	 * of twelve cleanable items was twelve boxes inside a box — the Single-Nesting violation
	 * 19D removed from the three data tables, in its last and most widespread spelling. The
	 * border now belongs to whatever contains the list; rows are separated by hairlines and
	 * selection is a step up the surface scale, which is also what makes five screens read as
	 * the same application.
	 */
	interface Props {
		checked?: boolean;
		onCheckedChange?: (value: boolean) => void;
		label: string | { primary: string; parts: string[] };
		titleHint?: string;
		explanation?: string;
		/** For a consequence the badge alone can't carry — irreversible, specific, visible without expanding. */
		warning?: string;
		size: { kind: 'bytes'; value: number } | { kind: 'unknown' } | { kind: 'text'; value: string };
		badge?: 'safe' | 'check-first';
		detail?: Snippet;
		discloseLabel?: (expanded: boolean) => string;
	}

	const {
		checked,
		onCheckedChange,
		label,
		titleHint,
		explanation,
		warning,
		size,
		badge,
		detail,
		discloseLabel = (expanded) => (expanded ? t('Hide details') : t('Show details'))
	}: Props = $props();

	let expanded = $state(false);

	const hasCheckbox = $derived(checked !== undefined);
	const sizeText = $derived(
		size.kind === 'bytes' ? formatBytes(size.value) : size.kind === 'text' ? size.value : '—'
	);
</script>

<li class="scan-result-row" class:selected={checked === true}>
	<div class="row">
		{#if hasCheckbox}
			<label class="pick">
				<Checkbox {checked} onCheckedChange={(value) => onCheckedChange?.(value)} />
				<span class="identity">
					{#if typeof label === 'string'}
						<span class="primary">{label}</span>
					{:else}
						<span class="primary">{label.primary}</span>
						{#each keyed(label.parts, (part) => part) as { key, item: part } (key)}
							<span class="part">{part}</span>
						{/each}
					{/if}
					{#if titleHint}
						<span class="hint" title={titleHint}>{t('from {path}', { path: titleHint })}</span>
					{/if}
				</span>
			</label>
		{:else}
			<span class="identity no-pick">
				{#if typeof label === 'string'}
					<span class="primary">{label}</span>
				{:else}
					<span class="primary">{label.primary}</span>
					{#each keyed(label.parts, (part) => part) as { key, item: part } (key)}
						<span class="part">{part}</span>
					{/each}
				{/if}
				{#if titleHint}
					<span class="hint" title={titleHint}>{t('from {path}', { path: titleHint })}</span>
				{/if}
			</span>
		{/if}

		<div class="meta">
			<!-- Phase 31F: "safe to clean" is the default classification, not news — repeating it on
			     every row of a list of hundreds is noise. Only the exception, "check first", earns a
			     badge; a row with no badge at all now reads as the safe, ordinary case. -->
			{#if badge === 'check-first'}
				<Badge variant={badge} label={t('Check first')} />
			{/if}
			<span class="size">{sizeText}</span>
		</div>
	</div>

	{#if explanation}
		<p class="explanation" class:pick-explained={hasCheckbox}>{explanation}</p>
	{/if}

	{#if warning}
		<p class="warning">{warning}</p>
	{/if}

	{#if detail}
		<button
			type="button"
			class="disclose"
			aria-expanded={expanded}
			onclick={() => (expanded = !expanded)}
		>
			{discloseLabel(expanded)}
		</button>

		{#if expanded}
			<div class="detail">
				{@render detail()}
			</div>
		{/if}
	{/if}
</li>

<style>
	.scan-result-row {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		justify-content: center;
		min-height: var(--row-height);
		padding: var(--space-2) var(--bleed);
		border-radius: var(--radius-md);
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	.scan-result-row:hover {
		background: var(--color-row-wash);
	}

	/* The checkbox says it is ticked; the row stays lit the way it is under the pointer. */
	.scan-result-row.selected {
		background: var(--color-row-wash);
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}

	.pick {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
		flex: 1;
		cursor: pointer;
	}

	.identity {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: var(--space-2);
		min-width: 0;
		flex: 1;
	}

	.identity.no-pick {
		flex: 1;
	}

	.primary {
		font-weight: var(--font-weight-medium);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.part,
	.hint {
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		white-space: nowrap;
	}

	.part {
		font-family: var(--font-data);
		user-select: text;
	}

	.hint {
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
		max-width: 100%;
	}

	.meta {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		flex-shrink: 0;
	}

	/* Sizes are read down a column, one against the next. */
	.size {
		min-width: 5rem;
		text-align: right;
		font-variant-numeric: tabular-nums;
		user-select: text;
		white-space: nowrap;
	}

	/* Under the name it explains, not under the checkbox. */
	.pick-explained {
		padding-left: calc(1.25rem + var(--space-3));
	}

	.explanation {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.warning {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-danger);
	}

	.disclose {
		align-self: flex-start;
		padding: 0;
		border: none;
		background: none;
		color: var(--color-ink-muted);
		font: inherit;
		font-size: var(--text-xs);
		text-decoration: underline;
		cursor: pointer;
	}

	.disclose:hover {
		color: var(--color-ink);
	}

	.detail {
		margin-top: var(--space-1);
	}

	@media (prefers-reduced-motion: reduce) {
		.scan-result-row {
			transition: none;
		}
	}
</style>
