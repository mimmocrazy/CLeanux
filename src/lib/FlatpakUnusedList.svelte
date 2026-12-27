<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { FlatpakReport, UnusedRef } from './types';
	import EmptyState from './EmptyState.svelte';
	import FoldGroup from './FoldGroup.svelte';
	import { formatBytes } from './format';
	import ProgressBar from './ProgressBar.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { keyed } from './keyed';

	/**
	 * Lists Flatpak runtimes no installed application still needs.
	 *
	 * The two installations are shown as separate groups and cleaned by separate verbs,
	 * because they differ in the one way the user cares about: the user installation is
	 * their own directory and needs no authentication, the system one is root-owned and
	 * does. Collapsing them into a single "Clean" would hide that.
	 *
	 * Every ref is named individually. There is no aggregate verb that acts on both.
	 *
	 * Selection is deliberately absent here, unlike the snap list: `flatpak uninstall
	 * --unused` decides the set itself and has no per-ref form, so offering checkboxes would
	 * imply a precision the underlying command does not have. What is listed is what flatpak
	 * said, and the list says plainly that flatpak recomputes it when the cleanup runs.
	 *
	 * Phase 61C: two ruled groups in the Cleaner's grammar, each with its own ghost "Clean…" in
	 * its head. Red belongs to the confirmation that follows, not to the list.
	 */
	interface Props {
		available: boolean;
		report: FlatpakReport | null;
		loading: boolean;
		/** Set when the last scan failed with nothing listed yet. Cleared by the next attempt. */
		error?: string | null;
		onScan: () => void;
		/** The list never removes anything itself; the parent confirms first. */
		onRequestClean: (installation: 'user' | 'system', refs: UnusedRef[]) => void;
	}

	const { available, report, loading, error = null, onScan, onRequestClean }: Props = $props();

	const installations = $derived([
		{
			key: 'user' as const,
			title: t('Your Flatpak runtimes'),
			qualifier: t('in your home folder, no authentication'),
			verb: t('Clean your installation'),
			refs: report?.user ?? []
		},
		{
			key: 'system' as const,
			title: t('System Flatpak runtimes'),
			qualifier: t('shared by every account, asks to authenticate'),
			verb: t('Clean the system installation'),
			refs: report?.system ?? []
		}
	]);
	const shown = $derived(installations.filter((group) => group.refs.length > 0));
	const empty = $derived(installations.filter((group) => group.refs.length === 0));
	const largest = $derived(
		Math.max(1, ...installations.flatMap((group) => group.refs.map((ref) => ref.size_bytes ?? 0)))
	);

	function displayRef(entry: UnusedRef): string {
		return entry.branch ? `${entry.id}/${entry.branch}` : entry.id;
	}

	function total(refs: UnusedRef[]): number {
		return refs.reduce((sum, entry) => sum + (entry.size_bytes ?? 0), 0);
	}
</script>

<div class="flatpak">
	{#if !available || report === null}
		<section class="alone" aria-labelledby="flatpak-unused">
			<h2 id="flatpak-unused">{t('Unused Flatpak runtimes')}</h2>
			{#if !available}
				<p class="nothing">{t('Flatpak is not installed, so there are no runtimes to clean.')}</p>
			{:else if loading}
				<ProgressBar label={t('Asking flatpak')} caption={t('Checking both installations for runtimes no application still needs.')} />
			{:else if error}
				<StatusCallout tone="error" title={t('The Flatpak scan failed')} message={error} onRetry={onScan} />
			{:else}
				<EmptyState
					compact
					title={t('Nothing scanned yet')}
					description={t('Applications share runtimes, and the last one to go leaves its runtime behind. A scan asks flatpak which are unused and removes nothing.')}
				/>
			{/if}
		</section>
	{:else if shown.length === 0}
		<section class="alone" aria-labelledby="flatpak-unused">
			<h2 id="flatpak-unused">{t('Unused Flatpak runtimes')}</h2>
			<p class="nothing">
				{t('No unused runtimes: every runtime in both installations is still needed by an application you have.')}
			</p>
		</section>
	{:else}
		{#each shown as group (group.key)}
			<div class="bleed">
				<FoldGroup
					id="cleaner/flatpak-{group.key}"
					title={group.title}
					count={group.refs.length}
					qualifier={group.qualifier}
					total={formatBytes(total(group.refs))}
				>
					{#snippet action()}
						<button
							type="button"
							class="btn btn-sm btn-ghost"
							aria-label={group.verb}
							onclick={() => onRequestClean(group.key, group.refs)}
						>
							{t('Clean…')}
						</button>
					{/snippet}
				<ul>
					{#each keyed(group.refs, (entry) => displayRef(entry)) as { key, item: entry } (key)}
						<li>
							<code class="ref">{displayRef(entry)}</code>
							<span class="size-bar" aria-hidden="true">
								<span style:width="{((entry.size_bytes ?? 0) / largest) * 100}%"></span>
							</span>
							<span class="row-size">{entry.size_bytes === null ? '—' : formatBytes(entry.size_bytes)}</span>
						</li>
					{/each}
				</ul>
				</FoldGroup>
			</div>
		{/each}

		{#if empty.length > 0}
			<p class="nothing">{empty.length === 1
					? t('Nothing unused in {place}.', { place: empty[0].title.toLowerCase() })
					: t('Nothing unused in {place} or {other}.', {
							place: empty[0].title.toLowerCase(),
							other: empty[1].title.toLowerCase()
						})}</p>
		{/if}
		<p class="note">
			{t('Flatpak decides the unused set again when the cleanup runs, so what it removes can differ from this list if something changed in between.')}
		</p>
	{/if}
</div>

<style>
	.flatpak {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		container: flatpak / inline-size;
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

	/* An application id and branch, so the data face. */
	.ref {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-sm);
		color: var(--color-ink);
	}

	/* The data carries the section's colour: each bar is the runtime's share of the largest. */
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

	@container flatpak (max-width: 36rem) {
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
