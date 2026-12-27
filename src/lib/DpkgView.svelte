<script lang="ts">
	import { t, tn, type Plain } from './i18n/index.svelte';
	import type { ConffileState, ResidualPackage } from './types';
	import { formatBytes } from './format';
	import { onMount } from 'svelte';
	import ActionBar from './ActionBar.svelte';
	import Badge from './Badge.svelte';
	import Checkbox from './Checkbox.svelte';
	import EmptyState from './EmptyState.svelte';
	import FoldGroup from './FoldGroup.svelte';
	import ProgressBar from './ProgressBar.svelte';
	import Skeleton from './Skeleton.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { KeyedSelection } from './selectionSet.svelte';
	import { gradual } from './gradual.svelte';
	import { keyed } from './keyed';

	const CONFFILE_STATES: Record<ConffileState, Plain> = {
		unmodified: 'unchanged since it was installed',
		locally_modified: 'you edited this file',
		already_deleted: 'already deleted — nothing to remove',
		unreadable: 'could not be read, so it could not be compared'
	};

	/**
	 * Lists packages that were removed but never purged, and what each one still holds.
	 *
	 * This is the phase's whole transparency argument in one component. dpkg's `rc` state is
	 * invisible in normal use, so the user has almost certainly never seen these packages
	 * before — which means listing a count and a "Purge all" button would be asking them to
	 * approve something they cannot evaluate. Every package is therefore listed
	 * individually, expandable to the exact files a purge would delete, and selection is per
	 * package. Nothing is purged from here: confirming hands the selection to the parent,
	 * which shows the preview dialog first.
	 *
	 * Phase 61C: one ruled group in the Cleaner's grammar. The verb is the selection bar's
	 * "Purge…", there only once something is ticked; the refresh is the page header's. An edited
	 * configuration file is still said on the row itself, without expanding anything.
	 */
	interface Props {
		packages: ResidualPackage[] | null;
		loading: boolean;
		/** Set when the last scan failed with nothing listed yet. Cleared by the next attempt. */
		error?: string | null;
		onScan: () => void;
		/** The list never purges anything itself; the parent decides after confirmation. */
		onRequestPurge: (packages: ResidualPackage[]) => void;
	}

	const { packages, loading, error = null, onScan, onRequestPurge }: Props = $props();

	const TITLE = t('Removed but not purged');

	const selection = new KeyedSelection<'all', ResidualPackage>(
		['all'],
		(pkg) => pkg.selector,
		(pkg) => pkg.bytes_on_disk
	);
	const selected = $derived(selection.sets.all);
	/** Which rows have their file list open. Independent per package. */
	let expanded = $state(new Set<string>());

	const list = $derived(packages ?? []);
	const rows = gradual(() => list.length);
	$effect(() => {
		// Not while the list is being read for the first time: there is nothing to compare with yet.
		if (packages !== null) selection.keepOnly('all', list);
	});
	const selectedPackages = $derived(list.filter((p) => selected.has(p.selector)));
	const selectedBytes = $derived(selection.selectedTotal('all', list));
	const totalBytes = $derived(selection.total(list));
	const largest = $derived(Math.max(1, ...list.map((p) => p.bytes_on_disk)));
	const all = $derived(list.length > 0 && selected.size === list.length);

	function requestPurge() {
		if (selectedPackages.length === 0) return;
		onRequestPurge(selectedPackages);
	}

	function toggleExpanded(selector: string) {
		const next = new Set(expanded);
		if (!next.delete(selector)) next.add(selector);
		expanded = next;
	}

	/** Clears the selection once the packages have been purged or a scan starts over. */
	export function clearSelection() {
		selection.clear('all');
	}

	onMount(() => {
		if (packages === null && !loading) {
			onScan();
		}
	});

	function fileName(path: string): string {
		return path.slice(path.lastIndexOf('/') + 1);
	}

	/** The row's own warning: the one thing a purge can destroy that cannot be got back. */
	function warningFor(pkg: ResidualPackage): string {
		const modified = pkg.conffiles.filter((c) => c.state === 'locally_modified').length;
		const unreadable = pkg.conffiles.filter((c) => c.state === 'unreadable').length;
		return [
			modified > 0
				? tn(
						modified,
						'One configuration file has been edited since it was installed. Purging deletes your version.',
						'{n} configuration files have been edited since it was installed. Purging deletes your version.'
					)
				: '',
			unreadable > 0
				? tn(
						unreadable,
						'One configuration file could not be read, so there is no way to tell whether you edited it.',
						'{n} configuration files could not be read, so there is no way to tell whether you edited them.'
					)
				: ''
		]
			.filter(Boolean)
			.join(' ');
	}
</script>

<div class="dpkg">
	{#if packages === null && error}
		<StatusCallout tone="error" title={t('The scan failed')} message={error} onRetry={onScan} />
	{:else if packages === null && loading}
		<ProgressBar label={t('Scanning residual packages')} caption={t('Reading dpkg’s database…')} />
		<Skeleton rows={5} />
	{:else if packages === null}
		<EmptyState compact title={t('Nothing scanned yet')} description={t('Removing a package leaves its configuration behind. dpkg keeps these entries indefinitely, marked rc, and nothing else on the system mentions them again.')} />
	{:else if list.length === 0}
		<p class="nothing">{t('No packages are waiting to be purged.')}</p>
	{:else}
		<div class="bleed">
			<FoldGroup
				id="cleaner/dpkg"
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
				{#each keyed(list.slice(0, rows.room), (pkg) => pkg.selector) as { key, item: pkg } (key)}
					{@const warning = warningFor(pkg)}
					{@const open = expanded.has(pkg.selector)}
					<li class:selected={selected.has(pkg.selector)}>
						<div class="row">
							<label class="pick">
								<Checkbox
									checked={selected.has(pkg.selector)}
									onCheckedChange={() => selection.toggle('all', pkg.selector)}
								/>
								<span class="row-text">
									<span class="row-name">{pkg.name}</span>
									<span class="row-detail">
										<span>{pkg.architecture}</span>
										{#if pkg.version}<code class="version">{pkg.version}</code>{/if}
										{#if pkg.summary}<span class="summary" title={pkg.summary}>{pkg.summary}</span>{/if}
									</span>
								</span>
							</label>
							<!-- The one pill a row may carry: the Safe half of the mapping stays silent. -->
							<span class="flag">
								{#if warning}<Badge variant="check-first" label={t('Check first')} />{/if}
							</span>
							<span class="size-bar" class:empty={pkg.bytes_on_disk === 0} aria-hidden="true">
								<span style:width="{(pkg.bytes_on_disk / largest) * 100}%"></span>
							</span>
							<span class="row-size">
								{pkg.bytes_on_disk === 0 ? t('database entry only') : formatBytes(pkg.bytes_on_disk)}
							</span>
						</div>

						{#if warning}
							<p class="warning">{warning}</p>
						{/if}

						<!-- Nothing to disclose for a database-only entry: the size column already says so. -->
						{#if pkg.conffiles.length + pkg.info_files.length > 0}
							<button
								type="button"
								class="disclose"
								aria-expanded={open}
								onclick={() => toggleExpanded(pkg.selector)}
							>
								{open
									? t('Hide what purging removes ({n})', { n: pkg.conffiles.length + pkg.info_files.length })
									: t('Show what purging removes ({n})', { n: pkg.conffiles.length + pkg.info_files.length })}
							</button>
						{/if}

						{#if open}
							<div class="detail">
								{#if pkg.conffiles.length > 0}
									<h3>{t('Configuration files')}</h3>
									<ul class="files">
										{#each keyed(pkg.conffiles, (conffile) => conffile.path) as { key, item: conffile } (key)}
											<li class:flagged={conffile.state === 'locally_modified'}>
												<span class="path" title={conffile.path}>{conffile.path}</span>
												<span class="state">{t(CONFFILE_STATES[conffile.state])}</span>
												<span class="file-size">
													{conffile.state === 'already_deleted' ? '—' : formatBytes(conffile.size_bytes)}
												</span>
											</li>
										{/each}
									</ul>
								{:else}
									<p class="none">
										{t('This package left no configuration file. Purging removes its dpkg database entry and frees no space.')}
									</p>
								{/if}

								{#if pkg.info_files.length > 0}
									<h3>{t('dpkg bookkeeping')}</h3>
									<ul class="files">
										{#each keyed(pkg.info_files, (info) => info) as { key, item: info } (key)}
											<li>
												<span class="path" title={info}>{fileName(info)}</span>
												<span class="state">
													{fileName(info).endsWith('.postrm') ? t('the script dpkg runs as root while purging') : ''}
												</span>
											</li>
										{/each}
									</ul>
								{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
			</FoldGroup>
		</div>
	{/if}

	<ActionBar
		count={selected.size}
		noun={['package', 'packages']}
		size={formatBytes(selectedBytes)}
		total={formatBytes(totalBytes)}
	>
		<button type="button" class="btn btn-sm btn-ghost" onclick={clearSelection}>{t('Clear selection')}</button>
		<button type="button" class="btn btn-sm btn-primary" onclick={requestPurge}>{t('Purge…')}</button>
	</ActionBar>
</div>

<style>
	.dpkg {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		container: dpkg / inline-size;
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	/* The package row: the pick, its warning and its file list stacked under one hairline. */
	li {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-2) var(--bleed);
		border-radius: var(--radius-md);
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	li:hover {
		background-color: var(--color-row-wash);
	}

	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 6rem 7rem 8rem;
		align-items: center;
		gap: var(--space-3);
		min-height: calc(var(--row-height) - 2 * var(--space-2));
	}

	/* A fixed column, empty on a safe row, so the size bars line up down the list. */
	.flag {
		display: flex;
		justify-content: flex-end;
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

	.row-detail > span {
		flex-shrink: 0;
	}

	.row-detail > .summary {
		flex-shrink: 1;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* A version string, so the data face. */
	.version {
		font-family: var(--font-data);
		user-select: text;
		color: var(--color-ink-faint);
	}

	/* The data carries the section's colour: each bar is the package's share of the largest. */
	.size-bar {
		height: var(--space-1);
		border-radius: var(--radius-xs);
		background: var(--color-surface-3);
		overflow: hidden;
	}

	/* An empty track on a zero-byte row would draw a bar that measures nothing. */
	.size-bar.empty {
		visibility: hidden;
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
		white-space: nowrap;
	}

	/* Indented to the name, so the warning and the disclosure read as this package's. */
	.warning,
	.disclose,
	.detail {
		margin-left: calc(var(--control-sm) + var(--space-3));
	}

	.warning {
		margin-top: 0;
		margin-bottom: 0;
		max-width: 72ch;
		font-size: var(--text-xs);
		line-height: var(--leading-normal);
		color: var(--color-warning);
	}

	.disclose {
		align-self: flex-start;
		padding: 0;
		border: none;
		background: none;
		font: inherit;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		text-decoration: underline;
		text-decoration-color: var(--color-hairline);
		text-underline-offset: 3px;
		cursor: pointer;
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.disclose:hover {
		color: var(--color-ink);
	}

	.detail {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-1) 0 var(--space-2);
	}

	h3 {
		margin: var(--space-2) 0 0;
		font-size: var(--text-xs);
		font-weight: var(--font-weight-semibold);
		color: var(--color-ink-muted);
	}

	/* The exact files a purge deletes: ruled lines, no box, under the package they belong to. */
	.files {
		font-size: var(--text-xs);
	}

	.files li {
		flex-direction: row;
		align-items: baseline;
		gap: var(--space-3);
		padding: var(--space-1) 0;
		border-bottom: 1px solid color-mix(in srgb, var(--color-hairline) 60%, transparent);
		background: none;
	}

	.files li:last-child {
		border-bottom: none;
	}

	.files li.flagged .path,
	.files li.flagged .state {
		color: var(--color-warning);
	}

	.path {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-data);
		user-select: text;
	}

	.state {
		color: var(--color-ink-muted);
		white-space: nowrap;
	}

	.file-size {
		color: var(--color-ink-muted);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.none,
	.nothing {
		margin: 0;
		max-width: 72ch;
		font-size: var(--text-sm);
		line-height: var(--leading-normal);
		color: var(--color-ink-muted);
	}

	.none {
		font-size: var(--text-xs);
	}

	@container dpkg (max-width: 36rem) {
		.row {
			grid-template-columns: minmax(0, 1fr) auto 5.5rem;
		}

		.row-name,
		.row-size,
		.row-detail > .summary {
			white-space: normal;
			overflow-wrap: anywhere;
		}

		.row-detail {
			flex-wrap: wrap;
			column-gap: var(--space-2);
			row-gap: 0;
		}

		.size-bar {
			display: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		li,
		.disclose {
			transition: none;
		}
	}
</style>
