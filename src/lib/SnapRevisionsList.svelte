<script lang="ts">
	import { t } from './i18n/index.svelte';

	import type { SnapRevision } from './types';
	import ActionBar from './ActionBar.svelte';
	import Checkbox from './Checkbox.svelte';
	import EmptyState from './EmptyState.svelte';
	import FoldGroup from './FoldGroup.svelte';
	import { formatBytes } from './format';
	import ProgressBar from './ProgressBar.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { KeyedSelection } from './selectionSet.svelte';
	import { keyed } from './keyed';

	/**
	 * Lists snap revisions that are on disk but not in use.
	 *
	 * Like the orphaned-configs list, this shows things the user has never seen: `snap list`
	 * hides old revisions unless `--all` is passed, and even then never says what they cost.
	 * So every revision is listed individually with its version, revision number and size,
	 * selection is per revision, and there is deliberately **no "remove all" button** — a
	 * single button acting on a list nobody has read is the thing this project exists to not
	 * do.
	 *
	 * Phase 61C: a ruled group in the Cleaner's grammar instead of a card around an accordion.
	 * The verb lives in the selection bar, which appears only once something is ticked; the
	 * refresh is the page header's. Two facts stay on the list rather than buried: the active
	 * revision and the app's data are untouched, and the space snapd reports may not all come
	 * back immediately.
	 */
	interface Props {
		available: boolean;
		revisions: SnapRevision[] | null;
		totalBytes: number;
		loading: boolean;
		/** Set when the last scan failed with nothing listed yet. Cleared by the next attempt. */
		error?: string | null;
		onScan: () => void;
		/** The list never removes anything itself; the parent confirms first. */
		onRequestRemove: (revisions: SnapRevision[]) => void;
	}

	const { available, revisions, totalBytes, loading, error = null, onScan, onRequestRemove }: Props =
		$props();

	const TITLE = t('Old snap revisions');

	const selection = new KeyedSelection<'all', SnapRevision>(
		['all'],
		(r) => r.selector,
		(r) => r.size_bytes
	);
	const selected = $derived(selection.sets.all);

	const list = $derived(revisions ?? []);
	$effect(() => {
		// Not while the list is being read for the first time: there is nothing to compare with yet.
		if (revisions !== null) selection.keepOnly('all', list);
	});
	const selectedRevisions = $derived(list.filter((r) => selected.has(r.selector)));
	const selectedBytes = $derived(selection.selectedTotal('all', list));
	const largest = $derived(Math.max(1, ...list.map((r) => r.size_bytes)));
	const all = $derived(list.length > 0 && selected.size === list.length);

	function requestRemove() {
		if (selectedRevisions.length === 0) return;
		onRequestRemove(selectedRevisions);
	}

	/** Clears the selection once the revisions have been removed or a scan starts over. */
	export function clearSelection() {
		selection.clear('all');
	}
</script>

{#if list.length === 0}
	<section class="snap" aria-label={TITLE}>
		<h2>{TITLE}</h2>
		{#if !available}
			<p class="nothing">{t('Snap is not installed, so there are no old revisions to clean.')}</p>
		{:else if revisions === null && loading}
			<ProgressBar label={t('Asking snapd')} caption={t('Listing every revision kept on disk, and what each one costs.')} />
		{:else if revisions === null && error}
			<StatusCallout tone="error" title={t('The snap scan failed')} message={error} onRetry={onScan} />
		{:else if revisions === null}
			<EmptyState
				compact
				title={t('Nothing scanned yet')}
				description={t('Snap keeps the previous revision of every package after an update, indefinitely. A scan lists them, sized, and removes nothing.')}
			/>
		{:else if list.length === 0}
			<p class="nothing">{t('No old revisions: snapd is keeping nothing beyond the versions you actually run.')}</p>
		{/if}
	</section>
{:else}
	<div class="snap bleed">
		<FoldGroup
			id="cleaner/snap"
			title={TITLE}
			count={list.length}
			qualifier={t('asks to authenticate')}
			total={formatBytes(totalBytes)}
			pick={{
				checked: all,
				some: selected.size > 0,
				ticked: selected.size,
				label: all ? t('Deselect all {group}', { group: TITLE }) : t('Select all {group}', { group: TITLE }),
				onChange: () => selection.toggleAll('all', list)
			}}
		>
			<ul>
				{#each keyed(list, (revision) => revision.selector) as { key, item: revision } (key)}
					<li class:selected={selected.has(revision.selector)}>
						<label class="pick">
							<Checkbox
								checked={selected.has(revision.selector)}
								onCheckedChange={() => selection.toggle('all', revision.selector)}
							/>
							<span class="row-text">
								<span class="row-name">{revision.name}</span>
								<span class="row-detail">
									<code class="version">{revision.version}</code>
									<span>{t('revision {id}', { id: String(revision.revision) })}</span>
								</span>
							</span>
						</label>
						<span class="size-bar" aria-hidden="true">
							<span style:width="{(revision.size_bytes / largest) * 100}%"></span>
						</span>
						<span class="row-size">{formatBytes(revision.size_bytes)}</span>
					</li>
				{/each}
			</ul>
		</FoldGroup>
	</div>
	<p class="note">
		{t('Removing one leaves the version you run, and its data, untouched. Snapd may keep its own copy of a revision in its download cache until it prunes it, so the space freed can lag behind the figures above.')}
	</p>
{/if}

<ActionBar
	count={selected.size}
	noun={['revision', 'revisions']}
	size={formatBytes(selectedBytes)}
	total={formatBytes(totalBytes)}
>
	<button type="button" class="btn btn-sm btn-ghost" onclick={clearSelection}>{t('Clear selection')}</button>
	<button type="button" class="btn btn-sm btn-primary" onclick={requestRemove}>{t('Remove…')}</button>
</ActionBar>

<style>
	.snap {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		container: snap / inline-size;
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
		grid-template-columns: minmax(0, 1fr) 7rem 5.5rem;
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

	.pick {
		display: grid;
		grid-template-columns: var(--control-sm) minmax(0, 1fr);
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
		cursor: pointer;
	}

	.row-text {
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}

	.row-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-base);
		color: var(--color-ink);
	}

	.row-detail {
		display: flex;
		gap: var(--space-2);
		min-width: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		white-space: nowrap;
	}

	/* A version string, so the data face. */
	.version {
		overflow: hidden;
		text-overflow: ellipsis;
		font-family: var(--font-data);
		user-select: text;
		color: var(--color-ink-faint);
	}

	/* The data carries the section's colour: each bar is the revision's share of the largest. */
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

	.row-size {
		text-align: right;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}

	/* What the list cannot promise, said once under it rather than on every row. */
	.note,
	.nothing {
		margin: 0;
		max-width: 72ch;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
		line-height: var(--leading-normal);
	}

	.note {
		font-size: var(--text-xs);
	}

	@container snap (max-width: 36rem) {
		li {
			grid-template-columns: minmax(0, 1fr) 5.5rem;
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
