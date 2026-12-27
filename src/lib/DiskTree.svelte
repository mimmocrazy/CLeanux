<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { plural } from './sentence';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { Snippet } from 'svelte';
	import type { DiskEntry, DiskHidden, DiskLevel } from './types';
	import { formatBytes, formatShare } from './format';
	import ActionBar from './ActionBar.svelte';
	import Badge from './Badge.svelte';
	import Checkbox from './Checkbox.svelte';
	import DiskMosaic from './DiskMosaic.svelte';
	import { canPick, coveredBy, pickAll, togglePick } from './diskPick';
	import { keyed } from './keyed';
	import { KeyedSelection } from './selectionSet.svelte';
	import { isOpenable, tonesOf, within, type MosaicTone } from './viz/mosaicModel';

	/**
	 * One level of a scan: where you are, what is in it, and how big each thing is.
	 *
	 * Phase 64: the level is drawn twice, as a field of tiles and as this list, side by side when
	 * there is room. Same entries, same colours, one selection and one highlight between them.
	 *
	 * The bar beside each row is its share of *this* level's total, which is the comparison a
	 * person is actually making ("what is taking the space in here"). The size shown is disk
	 * usage — what deleting would free — with the apparent size available as a title, because
	 * the two genuinely differ and only one of them is a promise.
	 *
	 * Nothing is deleted from here: selecting hands the choice up to the parent, which shows the
	 * preview dialog first.
	 *
	 * **Two ways into a folder, on purpose.** The name opens it, replacing the level on screen
	 * and adding a crumb — that is how you go somewhere. The chevron expands it underneath its
	 * own row — that is how you compare two branches without losing either. A tree that only
	 * drills down makes "which of these two is the big one" a question you answer from memory.
	 */
	interface Props {
		level: DiskLevel;
		/** False after a cancelled scan: the numbers are partial, so deleting is refused. */
		complete: boolean;
		onOpen: (path: string) => void;
		/**
		 * The children of an expanded row. Resolves against the tree the scan already left in
		 * memory, so this reads no filesystem — but it is still a round trip, and a rejection
		 * is the parent's to report: this component only restores the row that failed to open.
		 */
		onExpand: (path: string) => Promise<DiskEntry[] | DiskLevel>;
		/**
		 * Phase 61D.1: the same level again with a larger `limit`, for "Show more". A level lists
		 * its biggest children only (a `node_modules` holds thousands, and drawing them all froze
		 * the window); the rest arrive as a count and a size until asked for.
		 */
		onLoadMore?: (path: string, limit: number) => Promise<DiskLevel>;
		onRequestDelete: (entries: DiskEntry[]) => void;
		/** A folder's biggest children, for the parts inside its tile. Without it tiles are plain. */
		onPeek?: (path: string) => Promise<DiskLevel>;
		/** What sits before the path, on its line. */
		lead?: Snippet;
	}

	const { level, complete, onOpen, onExpand, onLoadMore, onRequestDelete, onPeek, lead }: Props = $props();

	/** How many more rows one "Show more" asks for. Matches `DISK_LEVEL_LIMIT` in `disk.rs`. */
	const PAGE = 200;
	const NONE_HIDDEN: DiskHidden = { count: 0, disk_bytes: 0, apparent_bytes: 0 };

	/** A level's children and what it left unlisted. Older payloads and fixtures carry no `hidden`. */
	interface Listing {
		children: DiskEntry[];
		hidden: DiskHidden;
	}

	function listingOf(result: DiskEntry[] | DiskLevel): Listing {
		return Array.isArray(result)
			? { children: result, hidden: NONE_HIDDEN }
			: { children: result.children, hidden: result.hidden ?? NONE_HIDDEN };
	}

	/**
	 * Folders a build tool or package manager recreates on its own. A hint beside the name, never
	 * a selection: whether to delete a project's dependencies is the person's call, and the next
	 * build pays for it.
	 */
	const REBUILDABLE = new Set(['node_modules', 'target', '.venv', 'venv', '__pycache__', '.gradle', '.next', '.nuxt', '.parcel-cache', '.tox']);

	function isRebuildable(entry: DiskEntry): boolean {
		return entry.kind === 'directory' && REBUILDABLE.has(entry.name);
	}

	/** One flattened row of the visible tree: an entry, how deep it sits, and its own level's share. */
	interface Row {
		kind: 'entry';
		entry: DiskEntry;
		depth: number;
		share: number;
		/** The colour of its tile; a nested row carries its branch's. */
		tone: MosaicTone;
	}

	/** The line closing a level that listed only its biggest children. */
	interface MoreRow {
		kind: 'more';
		parent: string;
		depth: number;
		hidden: DiskHidden;
		shown: number;
	}

	const selection = new KeyedSelection<'all', DiskEntry>(
		['all'],
		(e) => e.path,
		(e) => e.disk_bytes
	);
	const selected = $derived(selection.sets.all);
	let expanded = $state<Set<string>>(new Set());
	/** Children already fetched, so collapsing and re-expanding costs nothing. */
	let cache = $state<Map<string, Listing>>(new Map());
	let loading = $state<Set<string>>(new Set());
	/**
	 * The top level after "Show more", tied to the `level` it extends: a fresh level from the
	 * parent (a refresh, a delete, a navigation) drops it rather than drawing an old page over it.
	 */
	let rootMore = $state.raw<{ base: DiskLevel; listing: Listing } | null>(null);
	let moreBusy = $state<string | null>(null);
	const rootListing = $derived<Listing>(
		rootMore !== null && rootMore.base === level ? rootMore.listing : listingOf(level)
	);

	// Moving to another directory clears the selection: a checkbox ticked in one folder must
	// never carry over into the delete dialog opened in another. The expansions go with it —
	// they describe a tree that is no longer the one on screen — and so does the cache, because
	// a navigation is also how the user returns after a deletion, when every size is stale.
	let hot = $state<string | null>(null);
	let shownPath = $state<string | null>(null);
	$effect(() => {
		if (level.entry.path !== shownPath) {
			shownPath = level.entry.path;
			selection.clear('all');
			expanded = new Set();
			cache = new Map();
			loading = new Set();
			rootMore = null;
			hot = null;
		}
	});

	/**
	 * The visible tree, depth-first, with each row's share computed against **its own siblings**.
	 *
	 * Measuring a nested row against the root's total would make every deep row read as 0% and
	 * the bar would stop meaning anything two levels down — which is precisely where a tree view
	 * earns its place.
	 */
	const tones = $derived(tonesOf(rootListing.children));
	const items = $derived(flatten(level.entry.path, rootListing, 0));
	/** The entry rows only: what selection, select-all and the delete dialog may ever see. */
	const rows = $derived(items.filter((item): item is Row => item.kind === 'entry'));

	function flatten(parent: string, listing: Listing, depth: number, branch?: MosaicTone): (Row | MoreRow)[] {
		const { children: entries, hidden } = listing;
		// The unlisted remainder counts toward the folder's total, or the listed rows' shares
		// would add up to more of the folder than they are.
		const total = entries.reduce((sum, entry) => sum + entry.disk_bytes, 0) + hidden.disk_bytes;

		const out: (Row | MoreRow)[] = entries.flatMap((entry) => {
			const tone = branch ?? tones.get(entry.path) ?? 'system';
			const row: Row = { kind: 'entry', entry, depth, share: shareOf(entry, total), tone };
			const children = expanded.has(entry.path) ? cache.get(entry.path) : undefined;
			return children ? [row, ...flatten(entry.path, children, depth + 1, tone)] : [row];
		});
		if (hidden.count > 0) out.push({ kind: 'more', parent, depth, hidden, shown: entries.length });
		return out;
	}

	async function showMore(more: MoreRow) {
		if (!onLoadMore || moreBusy !== null) return;
		moreBusy = more.parent;
		const base = level;
		try {
			const next = await onLoadMore(more.parent, more.shown + PAGE);
			const listing = listingOf(next);
			if (more.parent === base.entry.path) {
				if (base === level) rootMore = { base, listing };
			} else {
				cache = new Map(cache).set(more.parent, listing);
			}
		} catch {
			// The parent reports it; the row stays as it was, so pressing again is a retry.
		} finally {
			moreBusy = null;
		}
	}

	function countLabel(count: number): string {
		return tn(count, '{n} smaller item', '{n} smaller items');
	}

	/**
	 * An entry's share of its own level, unrounded.
	 *
	 * Rounding here — as this used to — collapses every share under half a percent to the same
	 * `0` a genuinely empty entry produces, which is what made a real-but-tiny folder render an
	 * indistinguishable, invisible bar (Phase 24C). Rounding now happens only where a whole
	 * number is actually required: `aria-valuenow`, and `formatShare`'s own >=1% branch.
	 */
	function shareOf(entry: DiskEntry, total: number): number {
		if (total <= 0) return 0;
		return Math.min(100, (entry.disk_bytes / total) * 100);
	}

	// Derived from the *visible* rows, not from the selection set: the delete dialog must never
	// be handed a path the user cannot point at on screen.
	const entries = $derived(rows.map((row) => row.entry));
	const selectedEntries = $derived(entries.filter((entry) => selected.has(entry.path)));
	/** Rows inside a ticked folder: ticked with it, and not on the list a second time. */
	const covered = $derived(coveredBy(entries, selected));
	const pickable = $derived(entries.filter(canPick));
	const chosen = $derived(pickable.filter((e) => selected.has(e.path) || covered.has(e.path)).length);
	const allChosen = $derived(pickable.length > 0 && chosen === pickable.length);
	const selectedBytes = $derived(
		selectedEntries.reduce((sum, entry) => sum + entry.disk_bytes, 0)
	);

	function setPicked(picked: Set<string>) {
		selection.sets = { ...selection.sets, all: picked };
	}

	/** From a row's checkbox or from its tile, so what cannot go is refused here for both. */
	function toggle(path: string) {
		if (pickable.some((entry) => entry.path === path)) setPicked(togglePick(selected, path));
	}

	/**
	 * Selects every visible row that can be deleted, or clears the selection if all of them
	 * already are. `rows` is the flattened, on-screen tree — collapsed branches are not in it, so this never
	 * selects a path the user cannot currently see (the same rule `collapse()` already enforces
	 * when a branch closes).
	 */
	function toggleAll() {
		setPicked(allChosen ? new Set() : pickAll(entries));
	}

	async function toggleExpand(entry: DiskEntry) {
		const path = entry.path;

		if (expanded.has(path)) {
			collapse(path);
			return;
		}

		const next = new Set(expanded);
		next.add(path);
		expanded = next;

		if (cache.has(path)) return;

		loading = new Set(loading).add(path);
		try {
			const children = await onExpand(path);
			cache = new Map(cache).set(path, listingOf(children));
		} catch {
			// The parent reports the failure. What this component owes is a chevron that does not
			// claim to be open over a branch that never loaded.
			const reverted = new Set(expanded);
			reverted.delete(path);
			expanded = reverted;
		} finally {
			const done = new Set(loading);
			done.delete(path);
			loading = done;
		}
	}

	/**
	 * Collapsing drops the branch's descendants from the selection.
	 *
	 * A tick that survives out of sight would put a path into the confirmation dialog that the
	 * user cannot see on the screen behind it — the one thing this project's transparency rule
	 * forbids outright. The *expansions* underneath are kept, because re-opening the branch and
	 * finding it as you left it costs nothing and deletes nothing.
	 */
	function collapse(path: string) {
		const nextExpanded = new Set(expanded);
		nextExpanded.delete(path);
		expanded = nextExpanded;

		const nextSelected = new Set(
			[...selected].filter((candidate) => candidate === path || !within(candidate, path))
		);
		if (nextSelected.size !== selected.size) {
			setPicked(nextSelected);
		}
	}

	/** The one-word reason a row's size is not what it looks like. */
	function badge(entry: DiskEntry): string | null {
		if (entry.unreadable) return 'unreadable';
		if (entry.kind === 'mount_point') return t('another filesystem');
		if (entry.kind === 'symlink') return 'link';
		if (entry.excluded_from_total) return t('counted elsewhere');
		if (entry.hard_linked) return t('hard link');
		return null;
	}

	/** Why a row has no box, or a box that does not move. */
	function pickNote(entry: DiskEntry): string | undefined {
		if (entry.locked === 'outside_home') return t('Outside your home folder: it can be looked at, not deleted');
		if (entry.locked === 'other_filesystem') {
			return entry.kind === 'mount_point' ? t('Another drive: it can be looked at, not deleted') : t('Holds another drive, so it cannot be deleted whole');
		}
		return covered.has(entry.path) ? t('Goes with the folder it is in') : undefined;
	}

	function requestDelete() {
		if (selectedEntries.length === 0) return;
		onRequestDelete(selectedEntries);
	}

	/** Clears the selection once the chosen items have been deleted. */
	export function clearSelection() {
		selection.clear('all');
	}
</script>

<section class="tree">
	<!-- Where you are, then what it weighs. The last crumb is where you are, so it is text with
	     `aria-current`, not a button to the page you are on. -->
	<div class="tree-header">
		{@render lead?.()}
		<nav class="path" aria-label={t('Location')}>
			{#each keyed(level.breadcrumb, (crumb) => crumb.path) as { key, item: crumb }, index (key)}
				{#if index > 0}
					<span class="separator" aria-hidden="true"><ChevronRight size={13} strokeWidth={1.5} /></span>
				{/if}
				{#if index === level.breadcrumb.length - 1}
					<span class="here" aria-current="location">{crumb.name}</span>
				{:else}
					<button type="button" class="crumb" onclick={() => onOpen(crumb.path)}>{crumb.name}</button>
				{/if}
			{/each}
		</nav>

		<div class="here-total">
			<span class="total">{formatBytes(level.entry.disk_bytes)}</span>
			<span class="items">
				{plural(level.entry.entry_count, 'item', 'items')}
			</span>
		</div>
	</div>

	{#if rootListing.children.length === 0}
		<p class="empty">
			{level.entry.unreadable
				? t('This folder could not be read, so what it holds is unknown.')
				: t('Nothing in this folder.')}
		</p>
	{:else}
		<div class="split">
		<div class="field">
			<DiskMosaic
				{level}
				load={onPeek}
				{selected}
				{hot}
				onHot={(path) => (hot = path)}
				{onOpen}
				onToggle={toggle}
			/>
		</div>

		<!-- The verb is not here but in the ActionBar, pinned to the bottom of the content and absent
		     until something is chosen, where every list keeps it (Phase 61D). `.header-cols` shares
		     its columns with `.row`, so the labels stay over their data. -->
		<div class="list">
		<div class="headers">
			<div class="header-cols">
				{#if pickable.length > 0}
					<label class="pick" title={allChosen ? t('Deselect all') : t('Select all')}>
						<Checkbox
							checked={allChosen}
							indeterminate={chosen > 0 && !allChosen}
							ariaLabel={allChosen ? t('Deselect all') : t('Select all')}
							onCheckedChange={toggleAll}
						/>
					</label>
				{:else}
					<span></span>
				{/if}
				<span class="header">{t('Name')}</span>
				<!-- "Its", not "this": once a branch is expanded, a nested row's bar is measured
				     against the folder it is in, which is no longer the folder you are looking at. -->
				<span class="header">{t('Share')}</span>
				<span class="header numeric">{t('Size')}</span>
			</div>
		</div>

		{#key level.entry.path}
		<ul class="entries">
			{#each keyed(items, (row) => (row.kind === 'entry' ? row.entry.path : `more:${row.parent}`)) as { key, item: row }, i (key)}
				{#if row.kind === 'more'}
					<!-- Not an entry: no checkbox, nothing to select. A count and a size, honest about
					     what is not drawn, and the way to draw it. -->
					<li class="row more" data-depth={row.depth}>
						<span class="pick" aria-hidden="true"></span>
						<span class="name-cell more-cell" style:padding-left="{row.depth * 1.15 + 1.5}rem">
							<span class="more-count">{countLabel(row.hidden.count)}</span>
							{#if onLoadMore}
								<button
									type="button"
									class="btn btn-ghost btn-sm"
									aria-busy={moreBusy === row.parent}
									disabled={moreBusy !== null}
									onclick={() => showMore(row)}
								>
									{t('Show {n} more', { n: Math.min(PAGE, row.hidden.count) })}
								</button>
							{/if}
						</span>
						<span class="share-cell" aria-hidden="true"></span>
						<span class="size more-size" title={t('{size} apparent size', { size: formatBytes(row.hidden.apparent_bytes) })}>
							{formatBytes(row.hidden.disk_bytes)}
						</span>
					</li>
				{:else}
				<li
					class="row rise"
					class:hot={hot === row.entry.path}
					data-depth={row.depth}
					style:--i={Math.min(i, 14)}
					style:--check-fill="var(--viz-{row.tone})"
					style:--check-ink="var(--viz-on-used)"
					onpointerenter={() => (hot = row.entry.path)}
					onpointerleave={() => (hot = null)}
				>
					<!-- No box on what cannot be deleted from here; the pointer says why. -->
					<span class="pick" title={pickNote(row.entry)}>
						{#if canPick(row.entry)}
							<Checkbox
								checked={selected.has(row.entry.path) || covered.has(row.entry.path)}
								disabled={covered.has(row.entry.path)}
								ariaLabel={t('Select {name}', { name: row.entry.name })}
								onCheckedChange={() => toggle(row.entry.path)}
							/>
						{/if}
					</span>

					<!--
						The caveat badge sits beside the name it qualifies rather than in a column of its
						own. 19D left that column as a fixed 8rem track and flagged it: each row is its own
						grid, so a content-sized track cannot align across rows, and a fixed one wastes the
						width on every row that has no caveat. Putting the badge next to the name removes
						the column instead of tuning it — and it reads better, because "another filesystem"
						is a fact about *this* entry, not a value in a series.

						The chevron and the depth indent live in this cell too, rather than in a column of
						their own. A fixed chevron track would put every chevron at the same x however deep
						its row sat, which is the one thing that must not happen: the staircase *is* the
						tree. Keeping it here also leaves the grid contract at one track list.
					-->
					<span class="name-cell" style:padding-left="{row.depth * 1.15}rem">
						{#if isOpenable(row.entry)}
							<button
								type="button"
								class="twist"
								class:open={expanded.has(row.entry.path)}
								aria-expanded={expanded.has(row.entry.path)}
								aria-busy={loading.has(row.entry.path)}
								aria-label="{expanded.has(row.entry.path)
									? t('Collapse')
									: t('Expand')} {row.entry.name}"
								onclick={() => toggleExpand(row.entry)}
							>
								<ChevronRight size={14} strokeWidth={1.75} />
							</button>
						{:else}
							<span class="twist-spacer" aria-hidden="true"></span>
						{/if}

						{#if isOpenable(row.entry)}
							<button
								type="button"
								class="name openable"
								title={row.entry.path}
								onclick={() => onOpen(row.entry.path)}
							>
								{row.entry.name}
							</button>
						{:else}
							<span class="name" title={row.entry.path}>{row.entry.name}</span>
						{/if}
						{#if badge(row.entry)}
							<Badge label={badge(row.entry)!} />
						{/if}
						{#if isRebuildable(row.entry)}
							<span
								class="hint"
								title={t('Its tool recreates it (npm install, cargo build, pip…). Deleting frees the space; the next build downloads or compiles it again.')}
							>
								{t('rebuildable')}
							</span>
						{/if}
					</span>

					<!--
						The bar and its own figure. A bar alone is a comparison you can make but not
						quote; the percentage was already computed for the meter's `aria-valuenow`, and
						a sighted reader was the only one who could not read it.
					-->
					<span class="share-cell">
						<div
							class="bar"
							role="meter"
							aria-valuenow={Math.round(row.share)}
							aria-valuemin="0"
							aria-valuemax="100"
							aria-label={t('{name} is {share} of its folder', { name: row.entry.name, share: formatShare(row.share) })}
						>
							<div
								class="fill"
								class:nonzero={row.share > 0}
								style:width="{row.share}%"
							></div>
						</div>
						<span class="percent" aria-hidden="true">{formatShare(row.share)}</span>
					</span>

					<span class="size" title={t('{size} apparent size', { size: formatBytes(row.entry.apparent_bytes) })}>
						{formatBytes(row.entry.disk_bytes)}
					</span>
				</li>
				{/if}
			{/each}
		</ul>
		{/key}
		</div>
		</div>
	{/if}

	{#if rootListing.children.length > 0}
		<ActionBar count={selectedEntries.length} size={formatBytes(selectedBytes)}>
			{#if !complete}
				<span class="partial">{t('Partial scan — run it again before deleting.')}</span>
			{/if}
			<!-- A quiet verb: the red, and the list of what goes, are DiskDeleteConfirmDialog's. -->
			<button type="button" class="btn" disabled={!complete} onclick={requestDelete}>
				{t('Delete selected…')}
			</button>
		</ActionBar>
	{/if}
</section>

<style>
	.tree {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		min-width: 0;
		container-type: inline-size;
	}

	.tree-header {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-4);
		min-height: var(--control-lg);
	}

	/* The field over the list; beside it once both have room. The field stays in view while the
	   list scrolls, so a row further down still has its tile to point at. */
	.split {
		display: grid;
		gap: var(--space-5) var(--space-6);
		align-items: start;
	}

	.field {
		height: clamp(14rem, 38vh, 22rem);
	}

	.list {
		min-width: 0;
	}

	@container (min-width: 58rem) {
		.split {
			grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr);
		}

		.field {
			position: sticky;
			top: 0;
			height: clamp(18rem, calc(100vh - 17rem), 46rem);
		}
	}

	/* The crumbs are the only thing on screen that says *where* every figure below is measured
	   from, so they are set at the rows' own size, not smaller. */
	.path {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
		font-size: var(--text-base);
	}

	.separator {
		display: inline-flex;
		align-items: center;
		color: var(--color-ink-faint);
	}

	.crumb {
		border: none;
		background: none;
		padding: 0 var(--space-1);
		margin: 0 calc(-1 * var(--space-1));
		border-radius: var(--radius-sm);
		font: inherit;
		color: var(--color-ink-muted);
		cursor: pointer;
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.crumb:hover,
	.crumb:focus-visible {
		color: var(--color-ink);
	}

	.here {
		font-weight: var(--font-weight-semibold);
		color: var(--color-ink);
	}

	.here-total {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		margin-left: auto;
	}

	.total {
		font-size: var(--text-base);
		font-weight: var(--font-weight-semibold);
		font-variant-numeric: tabular-nums;
	}

	.items {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	/* The grid contract: one column layout, shared by the legend row and every row under it —
	   including the nested ones. Depth is an indent inside the name cell, never a second track
	   list, so a child row's size and share stay in the same columns as its parent's. A tree
	   whose columns step right as it deepens is a tree you cannot read down. */
	.header-cols,
	.row {
		display: grid;
		grid-template-columns: 1.5rem minmax(8rem, 1fr) minmax(7rem, 0.7fr) 5.5rem;
		align-items: center;
		gap: var(--space-3);
		padding-inline: var(--space-3);
	}

	/* The sticky column labels. Opaque on the page's own colour, so rows pass under it. */
	.headers {
		position: sticky;
		top: calc(-1 * var(--scroll-inset-top, 0px));
		z-index: var(--z-sticky);
		background: var(--color-canvas);
	}

	.header-cols {
		height: var(--row-height-compact);
	}


	.header {
		color: var(--color-ink-faint);
		font-size: var(--text-xs);
		font-weight: var(--font-weight-medium);
		letter-spacing: var(--tracking-xs);
	}

	.header.numeric {
		text-align: right;
	}

	.entries {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row {
		min-height: var(--row-height);
		border-radius: var(--radius-md);
		font-size: var(--text-base);
		border-radius: var(--radius-md);
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	/* Under the pointer here, or under it in the field. */
	.row:hover,
	.row.hot {
		background-color: var(--color-row-wash);
	}

	.pick {
		display: flex;
		align-items: center;
	}

	/* Only the header cell is a clickable master toggle — a per-row `.pick` stays a plain
	   layout wrapper around its own checkbox, so the pointer cursor is scoped to `.headers`. */
	.headers .pick {
		cursor: pointer;
	}

	.name-cell {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}

	/* The chevron. Not a `details`/`summary` pair, because the children of an expanded row are
	   siblings in the same grid rather than content nested inside it — that is what keeps their
	   columns aligned with the parent's. `aria-expanded` on the button says the same thing to a
	   screen reader without the markup having to nest. */
	.twist {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: var(--space-5);
		height: var(--space-5);
		padding: 0;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-ink-faint);
		cursor: pointer;
		transition:
			transform var(--motion-fast) var(--ease-standard),
			color var(--motion-fast) var(--ease-standard);
	}

	.twist:hover,
	.twist:focus-visible {
		color: var(--color-ink);
	}

	.twist.open {
		transform: rotate(90deg);
		color: var(--color-ink-muted);
	}

	/* While the children are on their way. The chevron stays put and stays legible: a spinner
	   here would be a bigger event than the thing it describes, which is an in-memory lookup. */
	.twist[aria-busy='true'] {
		opacity: 0.45;
	}

	/* A row with nothing to open still starts its name where its expandable siblings do. */
	.twist-spacer {
		flex-shrink: 0;
		width: var(--space-5);
	}

	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		text-align: left;
		/* A file or folder name is a path segment — selectable like any other path in the app,
		   except where the name is itself the click target for opening a folder (below). */
		user-select: text;
	}

	button.name {
		border: none;
		background: none;
		padding: 0;
		font: inherit;
		color: inherit;
		cursor: pointer;
		user-select: none;
	}

	button.name.openable {
		color: var(--color-ink);
	}

	.share-cell {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}

	.bar {
		flex: 1;
		min-width: 0;
		height: var(--space-2);
		border-radius: var(--radius-xs);
		background: var(--color-surface-2);
		overflow: hidden;
	}

	/* The figure the bar was already computing for its `aria-valuenow`. Fixed width and fixed
	   figures so a column of them ends on one right edge. `aria-hidden`, because the meter next
	   to it already announces the same number and a screen reader should not hear it twice. */
	.percent {
		flex-shrink: 0;
		width: 3rem;
		text-align: right;
		white-space: nowrap;
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		color: var(--color-ink-faint);
	}

	/* The colour of the entry's own tile, which is also its checkbox's. */
	.fill {
		height: 100%;
		border-radius: var(--radius-xs);
		background: var(--check-fill);
	}

	/* A share under roughly half a percent used to round to a zero-width bar — indistinguishable
	   from an entry with nothing in it. Any entry that measured to more than nothing keeps a
	   visible sliver; an entry that is genuinely 0% (no `nonzero` class) stays truly empty
	   (Phase 24C). */
	.fill.nonzero {
		min-width: var(--space-1);
	}

	.size {
		text-align: right;
		font-variant-numeric: tabular-nums;
		user-select: text;
	}


	/* A blocking condition, said in the check-first tone — red is the confirm step's alone. */
	.partial {
		font-size: var(--text-sm);
		color: var(--color-check-text);
	}

	/* The closing line of a capped level: quieter than an entry, no hover — nothing here is a thing
	   you can pick. */
	.row.more,
	.row.more:hover {
		background-color: transparent;
	}

	.more-cell {
		gap: var(--space-3);
	}

	.more-count,
	.more-size {
		color: var(--color-ink-muted);
	}

	.more-count {
		white-space: nowrap;
	}

	.hint {
		flex-shrink: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-faint);
	}

	.empty {
		margin: 0;
		padding: var(--space-8) 0;
		text-align: center;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}

	@media (prefers-reduced-motion: reduce) {
		.row,
		.crumb,
		.twist {
			transition: none;
		}
	}
</style>
