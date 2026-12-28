<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { BrewCleanup } from './types';
	import { brewItemName, brewKindLabel } from './cleanerItems';
	import FoldGroup from './FoldGroup.svelte';
	import { formatBytes } from './format';
	import ProgressBar from './ProgressBar.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { keyed } from './keyed';

	/**
	 * Old versions and downloads Homebrew no longer needs, by its own dry run.
	 *
	 * There are no tick boxes: `brew cleanup` takes the whole list or nothing. Shown only where
	 * Homebrew is installed, because most machines do not have it.
	 */
	interface Props {
		preview: BrewCleanup | null;
		loading: boolean;
		cleaning: boolean;
		/** Set when the last scan failed with nothing listed yet. Cleared by the next attempt. */
		error?: string | null;
		onScan: () => void;
		/** The list never removes anything itself; the parent confirms first. */
		onRequestClean: (preview: BrewCleanup) => void;
	}

	const { preview, loading, cleaning, error = null, onScan, onRequestClean }: Props = $props();

	const items = $derived([...(preview?.items ?? [])].sort((a, b) => (b.size_bytes ?? -1) - (a.size_bytes ?? -1)));
	const total = $derived(items.reduce((sum, item) => sum + (item.size_bytes ?? 0), 0));
	const largest = $derived(Math.max(1, ...items.map((item) => item.size_bytes ?? 0)));
</script>

<div class="brew">
	{#if items.length === 0}
		<section class="alone" aria-labelledby="brew-leftovers">
			<h2 id="brew-leftovers">{t('What Homebrew keeps')}</h2>
			{#if preview !== null}
				<p class="nothing">{t('Homebrew is keeping no old versions or downloads.')}</p>
			{:else if error}
				<StatusCallout tone="error" title={t('Homebrew could not be read')} message={error} onRetry={onScan} />
			{:else}
				<ProgressBar label={t('Asking Homebrew')} caption={t('Looking for old versions and downloads it no longer needs.')} />
			{/if}
		</section>
	{:else}
		<div class="bleed">
			<FoldGroup
				id="cleaner/brew"
				title={t('What Homebrew keeps')}
				count={items.length}
				qualifier={t('in Homebrew’s own folders, no authentication')}
				total={formatBytes(total)}
			>
				{#snippet action()}
					<button
						type="button"
						class="btn btn-sm btn-ghost"
						aria-label={t('Clean Homebrew')}
						disabled={cleaning || loading}
						onclick={() => preview && onRequestClean(preview)}
					>
						{cleaning ? t('Cleaning…') : t('Clean…')}
					</button>
				{/snippet}
				<ul>
					{#each keyed(items, (item) => item.path) as { key, item } (key)}
						<li>
							<code class="ref" title={item.path}>{brewItemName(item)}</code>
							<span class="kind">{brewKindLabel(item)}</span>
							<span class="size-bar" aria-hidden="true">
								<span style:width="{((item.size_bytes ?? 0) / largest) * 100}%"></span>
							</span>
							<span class="row-size">{item.size_bytes === null ? '—' : formatBytes(item.size_bytes)}</span>
						</li>
					{/each}
				</ul>
			</FoldGroup>
		</div>
	{/if}
</div>

<style>
	.brew {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		container: brew / inline-size;
	}

	.alone {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	h2 {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: var(--font-weight-semibold);
		letter-spacing: var(--tracking-lg);
		color: var(--color-ink);
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 8rem 7rem 5.5rem;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--row-height);
		padding: var(--space-2) var(--bleed);
		border-radius: var(--radius-md);
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	li:hover {
		background-color: var(--color-row-wash);
	}

	/* A version or a file name, so the data face. */
	.ref {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-sm);
		color: var(--color-ink);
	}

	/* The data carries the section's colour: each bar is the item's share of the largest. */
	.size-bar {
		height: var(--space-1);
		border-radius: var(--radius-xs);
		background: var(--color-surface-3);
		overflow: hidden;
	}

	.size-bar span {
		display: block;
		height: 100%;
		border-radius: var(--radius-xs);
		background: var(--metric-cleanup);
	}

	.kind {
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}

	.row-size {
		text-align: right;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}

	.nothing {
		margin: 0;
		max-width: 72ch;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		line-height: var(--leading-normal);
	}

	@container brew (max-width: 36rem) {
		li {
			grid-template-columns: minmax(0, 1fr) 6rem 5.5rem;
		}

		.size-bar {
			display: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		li {
			transition: none;
		}
	}
</style>
