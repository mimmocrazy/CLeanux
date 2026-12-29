<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import type {
		CleanupCategory,
		CleanupItem,
		CleanupReport,
		DevCacheItem,
		DevCacheReport,
		LargeFileFolder,
		LargeFileItem,
		LeftoverItem,
		LeftoverReport
	} from './types';
	import { formatBytes, formatRelativeAge } from './format';
	import { onMount, untrack } from 'svelte';
	import ActionBar from './ActionBar.svelte';
	import Checkbox from './Checkbox.svelte';
	import EmptyState from './EmptyState.svelte';
	import FoldGroup from './FoldGroup.svelte';
	import FootnoteBand, { type Footnote } from './FootnoteBand.svelte';
	import ProgressBar from './ProgressBar.svelte';
	import Skeleton from './Skeleton.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { KeyedSelection } from './selectionSet.svelte';
	import { folds } from './stores/folds.svelte';
	import { cleanerStage } from './stores/cleanerStage.svelte';
	import { toneOfGroup } from './viz/diskModel';
	import { afterDeleting, type CleanupGroup } from './cleanerItems';
	import { sourceLabel } from './installedApps';
	import { keyed } from './keyed';

	/**
	 * Previews what the Cleaner's categories hold, letting the user pick exactly which items to
	 * remove.
	 *
	 * Selection is per item, not per category — the same principle `ProcessList` already
	 * applies to terminating "this one process" vs "the whole group." Nothing is deleted
	 * from here: the selection's verb hands it up to the parent, which shows the preview
	 * dialog before anything actually happens.
	 *
	 * Phase 31S split the page into four sub-tabs — `section` picks which one renders — and the
	 * component stays one instance across all four, so each section's lazy scan-on-demand
	 * behaviour is untouched.
	 *
	 * Phase 61C: one ruled list per section, grouped, and one selection across all four. The
	 * accordion cards and their per-category "Clean Safe" / "Clean Selected" buttons are gone:
	 * every row is visible, and the only verb is the sticky bar at the foot, which says how much
	 * is selected wherever it was ticked and opens a single grouped preview. The preview, not
	 * this list, is still where anything is confirmed.
	 *
	 * Phase 64: the cards and the bar beside every size are gone. The slab above the tabs already
	 * draws each item to scale, so the list only has to be easy to read, and the two answer each
	 * other through `cleanerStage`: pointing at a row lights its piece, ticking it lifts the piece
	 * in the colour the checkbox fills with, and pressing a piece ticks the row.
	 */
	interface Props {
		section: 'cache' | 'dev' | 'leftovers' | 'bigfiles';
		report: CleanupReport | null;
		loading: boolean;
		/** Set when the first scan failed. Cleared by the next attempt. */
		error?: string | null;
		onScan: () => void;
		/**
		 * The list never deletes anything itself; the parent previews the selection, one group per
		 * category, and decides after confirmation.
		 */
		onRequestDelete: (groups: CleanupGroup[]) => void;
		/**
		 * Phase 25A's "Developer Environments" — the slowest scan by far, so it is its own
		 * report, auto-scanned once on first entry to the `dev` sub-tab (Phase 35) rather than on
		 * app mount. Optional so a caller that only shows the cache section need not pass it.
		 */
		devCacheReport?: DevCacheReport | null;
		devCacheLoading?: boolean;
		devCacheError?: string | null;
		onScanDevCaches?: () => void;
		/** Phase 25B's "Leftover App Data" — same shape and the same first-entry auto-scan. */
		leftoversReport?: LeftoverReport | null;
		leftoversLoading?: boolean;
		leftoversError?: string | null;
		onScanLeftovers?: () => void;
		/**
		 * Phase 25C's "Large & Old Files" — the flat, already largest-first list
		 * `scan_large_files` returns. Folder is informational here, not a grouping dimension.
		 */
		largeFilesReport?: LargeFileItem[] | null;
		largeFilesLoading?: boolean;
		largeFilesError?: string | null;
		onScanLargeFiles?: () => void;
		/** The threshold the large-files scan ran at; the control for it is in the page header. */
		minSizeBytes?: number;
	}

	const {
		section,
		report,
		loading,
		error = null,
		onScan,
		onRequestDelete,
		devCacheReport = null,
		devCacheLoading = false,
		devCacheError = null,
		onScanDevCaches = () => {},
		leftoversReport = null,
		leftoversLoading = false,
		leftoversError = null,
		onScanLeftovers = () => {},
		largeFilesReport = null,
		largeFilesLoading = false,
		largeFilesError = null,
		onScanLargeFiles = () => {},
		minSizeBytes = 100 * 1024 * 1024
	}: Props = $props();

	/** What every row needs, whichever report it came from. */
	type Item = CleanupItem | DevCacheItem | LeftoverItem | LargeFileItem;

	/**
	 * A group's own key. The backend deletes by category, but three of them are reported in
	 * finer groups — dev caches by ecosystem, leftovers by packaging format — so the selection is
	 * keyed by group and folded back into categories only when the preview is asked for.
	 */
	type GroupKey =
		| 'cache'
		| 'trash'
		| 'apt_archives'
		| 'dnf_cache'
		| 'pacman_cache'
		| 'rust'
		| 'node'
		| 'python'
		| 'snap'
		| 'flatpak'
		| 'bigfiles';

	interface Group {
		key: GroupKey;
		category: CleanupCategory;
		title: string;
		/** What sets this group apart, said once in its heading rather than on every row. */
		qualifier?: string;
		items: Item[];
	}

	const GROUP_KEYS: GroupKey[] = [
		'cache',
		'trash',
		'apt_archives',
		'dnf_cache',
		'pacman_cache',
		'rust',
		'node',
		'python',
		'snap',
		'flatpak',
		'bigfiles'
	];

	const selection = new KeyedSelection<GroupKey, Item>(
		GROUP_KEYS,
		(item) => item.path,
		(item) => item.size_bytes
	);
	const selected = $derived(selection.sets);

	const LARGE_FILE_FOLDER_TITLES: Record<LargeFileFolder, string> = {
		download: t('Downloads'),
		documents: t('Documents'),
		music: t('Music'),
		pictures: t('Pictures'),
		videos: t('Videos'),
		desktop: t('Desktop')
	};

	const cacheGroups = $derived<Group[]>(
		report === null
			? []
			: [
					{ key: 'cache', category: 'cache', title: t('Application cache'), items: report.cache },
					{ key: 'trash', category: 'trash', title: t('Trash'), items: report.trash },
					{
						key: 'apt_archives',
						category: 'apt_archives',
						title: t('Downloaded package files (apt)'),
						qualifier: t('requires authentication'),
						items: report.apt_archives
					},
					{
						key: 'dnf_cache',
						category: 'dnf_cache',
						title: t('Downloaded package files (dnf)'),
						qualifier: t('requires authentication'),
						items: report.dnf_cache ?? []
					},
					{
						key: 'pacman_cache',
						category: 'pacman_cache',
						title: t('Downloaded package files (pacman)'),
						qualifier: t('may be needed for downgrades · requires authentication'),
						items: report.pacman_cache ?? []
					}
				]
	);

	const devGroups = $derived<Group[]>(
		devCacheReport === null
			? []
			: [
					{ key: 'rust', category: 'dev_cache', title: 'Rust', items: devCacheReport.rust },
					{ key: 'node', category: 'dev_cache', title: 'Node.js', items: devCacheReport.node },
					{ key: 'python', category: 'dev_cache', title: 'Python', items: devCacheReport.python }
				]
	);

	const leftoverGroups = $derived<Group[]>(
		leftoversReport === null
			? []
			: [
					{
						key: 'snap',
						category: 'leftover_app_data',
						title: 'Snap',
						qualifier: t('app data, not cache'),
						items: leftoversReport.snap
					},
					{
						key: 'flatpak',
						category: 'leftover_app_data',
						title: 'Flatpak',
						qualifier: t('app data, not cache'),
						items: leftoversReport.flatpak
					}
				]
	);

	const largeFileGroups = $derived<Group[]>(
		largeFilesReport === null
			? []
			: [
					{
						key: 'bigfiles',
						category: 'large_files',
						title: t('Largest first'),
						qualifier: t('your own files'),
						items: largeFilesReport
					}
				]
	);

	/** Every group of every report scanned so far: the selection's verb acts across all four tabs. */
	const allGroups = $derived([...cacheGroups, ...devGroups, ...leftoverGroups, ...largeFileGroups]);

	/**
	 * Only what is selected *and still in the report*. A rescan can drop an item the user had
	 * ticked; its id lingering in the set must not count towards the bar, nor reach the preview.
	 */
	const picked = $derived.by(() => {
		const byKey = new Map<GroupKey, Item[]>();
		let count = 0;
		let bytes = 0;
		for (const group of allGroups) {
			const paths = selected[group.key];
			if (paths.size === 0) continue;
			const items = group.items.filter((item) => paths.has(item.path));
			byKey.set(group.key, items);
			count += items.length;
			bytes += selection.total(items);
		}
		return { byKey, count, bytes };
	});

	const allBytes = $derived(allGroups.reduce((n, group) => n + selection.total(group.items), 0));

	/** The slab's ids are `<group>:<path>`, the same pair the selection is keyed by. */
	const slabIds = $derived(
		new Set([...picked.byKey].flatMap(([key, items]) => items.map((item) => `${key}:${item.path}`)))
	);
	$effect(() => {
		cleanerStage.selected = slabIds;
	});
	$effect(() => {
		cleanerStage.toggle = (ids) => {
			// A piece that stands for several small items ticks them all, or clears them all.
			const all = ids.every((id) => untrack(() => slabIds).has(id));
			for (const id of ids) {
				const cut = id.indexOf(':');
				const key = id.slice(0, cut) as GroupKey;
				const path = id.slice(cut + 1);
				if (selected[key].has(path) === all) selection.toggle(key, path);
				folds.set(`cleaner/${key}`, true);
			}
		};
		return () => {
			cleanerStage.toggle = null;
			cleanerStage.hot = null;
			cleanerStage.selected = new Set();
		};
	});

	function toggleGroup(group: Group) {
		selection.toggleAll(group.key, group.items);
	}

	function clearAll() {
		for (const key of GROUP_KEYS) selection.clear(key);
	}

	/** Folds the per-group selection back into one group per category, for the preview. */
	function requestDelete() {
		const byCategory = new Map<CleanupCategory, Item[]>();
		for (const group of allGroups) {
			const items = picked.byKey.get(group.key);
			if (!items?.length) continue;
			byCategory.set(group.category, [...(byCategory.get(group.category) ?? []), ...items]);
		}
		const groups = [...byCategory].map(([category, items]) => ({ category, items }) as CleanupGroup);
		if (groups.length > 0) onRequestDelete(groups);
	}

	/** Clears a category's selection once its items have been deleted. */
	export function clearSelection(category: CleanupCategory) {
		for (const group of allGroups) {
			if (group.category === category) selection.clear(group.key);
		}
	}

	// Pacman archives can be the only local copy of an older version. Leave them to manual selection.
	const safeGroups = $derived(cacheGroups.filter((group) => group.key !== 'pacman_cache' && group.items.length > 0));

	export function hasSafeItems() {
		return safeGroups.length > 0;
	}

	/** Select only. The user still reviews every file before confirming deletion. */
	export function selectSafe() {
		for (const group of safeGroups) {
			if (group.items.some((item) => !selected[group.key].has(item.path))) {
				selection.toggleAll(group.key, group.items);
			}
		}
	}

	function secondary(group: Group, item: Item): { text?: string; path?: string } {
		if ('original_path' in item && item.original_path) return { text: t('from {path}', { path: item.original_path }) };
		if ('scope' in item) {
			return { text: item.scope === 'global' ? t('Global cache') : t('Project directory'), path: item.path };
		}
		if ('folder' in item) {
			const age = formatRelativeAge(item.modified_unix);
			return {
				text: `${LARGE_FILE_FOLDER_TITLES[item.folder]} · ${item.modified_unix === null ? age : t('Last modified {age}', { age })}`
			};
		}
		if (group.key === 'trash') return {};
		return { path: item.path, text: group.key === 'cache' ? afterDeleting(item.name) : undefined };
	}

	interface SectionView {
		groups: Group[];
		scanned: boolean;
		loading: boolean;
		error: string | null;
		retry: () => void;
		progress: { label: string; caption: string };
		unscanned: string;
		note: string;
	}

	const view = $derived<SectionView>(
		section === 'cache'
			? {
					groups: cacheGroups,
					scanned: report !== null,
					loading,
					error,
					retry: onScan,
					progress: { label: t('Scanning cleanable items'), caption: t('Reading cache, Trash and package archives…') },
					unscanned:
						t('A scan only looks: it lists what each category holds, sized, and removes nothing.'),
					note: t('What the scan measured, in 1024-based units (1 GB = 1,073,741,824 bytes). Cache and Trash are yours to delete; the package managers’ archives belong to the system, so deleting them asks you to authenticate.')
				}
			: section === 'dev'
				? {
						groups: devGroups,
						scanned: devCacheReport !== null,
						loading: devCacheLoading,
						error: devCacheError,
						retry: onScanDevCaches,
						progress: {
							label: t('Scanning developer environments'),
							caption: t('Walking your home directory for build and cache folders…')
						},
						unscanned:
							t('A scan walks your home directory for node_modules, target/, .venv and each ecosystem’s global cache, and only sizes what it finds.'),
						note: t('Build output and dependency folders under your home, plus each ecosystem’s global cache. Deleting one is safe but not free: the next build or install downloads or compiles it again.')
					}
				: section === 'leftovers'
					? {
							groups: leftoverGroups,
							scanned: leftoversReport !== null,
							loading: leftoversLoading,
							error: leftoversError,
							retry: onScanLeftovers,
							progress: {
								label: t('Scanning for leftover app data'),
								caption: t('Checking ~/snap and ~/.var/app against what is currently installed…')
							},
							unscanned:
								t('A scan lists every folder under ~/snap and ~/.var/app whose name no installed Snap or Flatpak claims.'),
							note: t('Folders under ~/snap and ~/.var/app that no installed Snap or Flatpak claims. This is app data — settings, saved files, sign-ins — not cache: reinstalling the app will not bring it back.')
						}
					: {
							groups: largeFileGroups,
							scanned: largeFilesReport !== null,
							loading: largeFilesLoading,
							error: largeFilesError,
							retry: onScanLargeFiles,
							progress: {
								label: t('Scanning for large files'),
								caption: t('Walking Downloads, Documents, Music, Pictures, Videos and Desktop…')
							},
							unscanned:
								t('A scan lists every file at or above the threshold in six of your folders, sized and dated, with nothing touched.'),
							note: t('Files of at least {size} in Downloads, Documents, Music, Pictures, Videos and Desktop. These are your own files: nothing here was checked against what is installed.', { size: formatBytes(minSizeBytes) })
						}
	);

	const shown = $derived(view.groups.filter((group) => group.items.length > 0));
	const unread = $derived(section === 'leftovers' ? (leftoversReport?.unread ?? []) : []);
	const empty = $derived(view.groups.filter((group) => group.items.length === 0 && !unread.some(({ source }) => source === group.key) && (group.key !== 'pacman_cache' || report?.pacman_cache !== undefined)));
	const notes = $derived<Footnote[]>(view.scanned ? [{ mark: '1', text: view.note }] : []);

	onMount(() => {
		if (!report && !loading) {
			onScan();
		}
	});

	/** Phase 35: the dev/leftovers/bigfiles sub-tabs auto-scan the first time they're entered
	    unscanned. `CleanupView` is one instance reused across all four sub-tabs (only `section`
	    changes), so this is keyed on `section` rather than `onMount`.

	    Each section latches the first time its branch runs, whether or not that run calls the
	    scan. A scan that fails leaves its report exactly as null as before — without the latch,
	    that reruns this effect and scans again, forever. The latch makes "once" a real once. */
	let devCacheAutoScanAttempted = $state(false);
	let leftoversAutoScanAttempted = $state(false);
	let largeFilesAutoScanAttempted = $state(false);

	$effect(() => {
		if (section === 'dev' && !devCacheAutoScanAttempted) {
			devCacheAutoScanAttempted = true;
			if (!devCacheReport && !devCacheLoading) onScanDevCaches();
		} else if (section === 'leftovers' && !leftoversAutoScanAttempted) {
			leftoversAutoScanAttempted = true;
			if (!leftoversReport && !leftoversLoading) onScanLeftovers();
		} else if (section === 'bigfiles' && !largeFilesAutoScanAttempted) {
			largeFilesAutoScanAttempted = true;
			if (!largeFilesReport && !largeFilesLoading) onScanLargeFiles();
		}
	});
</script>

<div class="cleaner">
	{#if !view.scanned && view.error}
		<StatusCallout tone="error" title={t('The scan failed')} message={view.error} onRetry={view.retry} />
	{:else if !view.scanned && view.loading}
		<ProgressBar label={view.progress.label} caption={view.progress.caption} />
		<Skeleton rows={6} />
	{:else if !view.scanned}
		<EmptyState compact title={t('Nothing scanned yet')} description={view.unscanned} />
	{:else}
		{#each shown as group, i (group.key)}
			{@const ids = selected[group.key]}
			{@const ticked = picked.byKey.get(group.key)?.length ?? 0}
			<div class="rise bleed" style:--check-fill="var(--viz-{toneOfGroup(group.key)})" style:--check-ink="var(--viz-on-freed)" style:--i={i * 2}>
				<FoldGroup
					id="cleaner/{group.key}"
					title={group.title}
					count={group.items.length}
					qualifier={group.qualifier}
					total={formatBytes(selection.total(group.items))}
					pick={{
						checked: ticked === group.items.length,
						some: ticked > 0,
						ticked,
						label: ticked === group.items.length
							? t('Deselect all {group}', { group: group.title })
							: t('Select all {group}', { group: group.title }),
						onChange: () => toggleGroup(group)
					}}
				>
				<ul>
					{#each keyed(group.items, (item) => item.path) as { key, item } (key)}
						{@const line = secondary(group, item)}
						{@const id = `${group.key}:${item.path}`}
						<li
							class:selected={ids.has(item.path)}
							class:hot={cleanerStage.hot === id}
							onpointerenter={() => (cleanerStage.hot = id)}
							onpointerleave={() => (cleanerStage.hot = null)}
						>
							<label class="pick">
								<Checkbox
									checked={ids.has(item.path)}
									onCheckedChange={() => selection.toggle(group.key, item.path)}
								/>
								<span class="row-text">
									<span class="row-name">{item.name}</span>
									{#if line.path}<code class="path" title={line.path}>{line.path}</code>{/if}
									{#if line.text}<span class="row-note" class:wide={!line.path}>{line.text}</span>{/if}
								</span>
							</label>
							<span class="row-size">{formatBytes(item.size_bytes)}</span>
						</li>
					{/each}
				</ul>
				</FoldGroup>
			</div>
		{/each}

		{#each keyed(unread, ({ source }) => source) as { key, item: { source, reason } } (key)}
			<StatusCallout
				tone="error"
				title={t('{source} could not be read', { source: sourceLabel(source) })}
				message={`${t('None of its folders is listed: some may belong to apps you still have.')} ${tb(reason)}`}
				onRetry={onScanLeftovers}
			/>
		{/each}

		{#if empty.length > 0}
			<p class="nothing">
				{#if section === 'bigfiles'}
					{t('Nothing found at or above {size}.', { size: formatBytes(minSizeBytes) })}
				{:else}
					{t('Nothing to clean in {groups}.', { groups: empty.map((group) => group.title).join(', ') })}
				{/if}
			</p>
		{/if}

		<FootnoteBand {notes} />
	{/if}

	<ActionBar
		count={picked.count}
		size={formatBytes(picked.bytes)}
		total={formatBytes(allBytes)}
	>
		<button type="button" class="btn btn-sm btn-ghost" onclick={clearAll}>{t('Clear selection')}</button>
		<button type="button" class="btn btn-sm btn-primary" onclick={requestDelete}>{t('Delete…')}</button>
	</ActionBar>
</div>

<style>
	.cleaner {
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
		container: cleaner / inline-size;
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: grid;
		align-items: center;
		gap: var(--space-4);
		padding-inline: var(--bleed);
		grid-template-columns: minmax(0, 1fr) 5.5rem;
		min-height: 2.875rem;
		border-radius: var(--radius-md);
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	/* `.hot` is the pointer on this row's piece of the slab: the row answers the same way. */
	li:hover,
	li.hot {
		background-color: var(--color-row-wash);
	}

	.pick {
		display: grid;
		grid-template-columns: 1.25rem minmax(0, 1fr);
		align-items: center;
		align-self: stretch;
		gap: var(--space-4);
		min-width: 0;
		cursor: pointer;
	}

	/* Name, where it is, and what to know about it, each on its own line down the page. */
	.row-text {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr) minmax(0, 1.1fr);
		align-items: baseline;
		gap: var(--space-4);
		min-width: 0;
	}

	.row-text > * {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-name {
		font-size: var(--text-base);
		font-weight: var(--font-weight-medium);
		color: var(--color-ink);
	}

	/* A path, so the data face. */
	.path {
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.row-note {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.row-note.wide {
		grid-column: 2 / -1;
	}

	.row-size {
		text-align: right;
		font-size: var(--text-base);
		font-weight: var(--font-weight-medium);
		font-variant-numeric: tabular-nums;
	}

	/* Groups that came back empty, said in one line under the ones that did not. */
	.nothing {
		margin: 0;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}

	/* Tighter, the path goes under the name so the note is read whole. */
	@container cleaner (max-width: 56rem) {
		li {
			min-height: 3.5rem;
		}

		.row-text {
			grid-template-columns: minmax(0, 1fr) minmax(0, 14rem);
			row-gap: 1px;
		}

		.path {
			grid-area: 2 / 1;
		}

		.row-note {
			grid-row: 1 / span 2;
			grid-column: 2;
			align-self: center;
		}
	}

	/* A narrow window puts where it is under what it is, rather than cutting both short. */
	@container cleaner (max-width: 44rem) {
		li {
			min-height: 3.5rem;
			padding-block: var(--space-2);
		}

		.row-name,
		.row-note {
			white-space: normal;
			overflow-wrap: anywhere;
		}

		.row-text {
			grid-template-columns: minmax(0, 1fr);
			gap: 1px;
		}

		.path,
		.row-note {
			grid-area: auto;
		}

		.row-note.wide {
			grid-column: auto;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		li {
			transition: none;
		}
	}
</style>
