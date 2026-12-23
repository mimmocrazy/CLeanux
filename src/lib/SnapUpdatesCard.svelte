<script lang="ts">
	import type { RefreshSchedule, SnapUpdate } from './types';
	import ActionBar from './ActionBar.svelte';
	import EmptyState from './EmptyState.svelte';
	import UpgradeList from './UpgradeList.svelte';
	import Package from '@lucide/svelte/icons/package';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { KeyedSelection } from './selectionSet.svelte';

	/**
	 * Lists snaps with a newer revision waiting, and says when snapd will install them anyway.
	 *
	 * That last part is the honest half. snapd refreshes on its own schedule — four times a
	 * day by default — so a button here is a way to get an update *sooner*, not the reason it
	 * happens at all. Presenting it as the latter would be taking credit for snapd's work.
	 */
	interface Props {
		available: boolean;
		updates: SnapUpdate[] | null;
		/** Set when snap is available but `snap refresh --list` itself failed. Checked even when
		 *  `updates` came back empty, since a failed scan and a genuinely up-to-date snapd both
		 *  yield `[]`. Optional so callers built before this field existed still typecheck;
		 *  treated the same as `null`. */
		error?: string | null;
		schedule: RefreshSchedule;
		loading: boolean;
		busy: boolean;
		onRequestRefresh: (names: string[]) => void;
	}

	const {
		available,
		updates,
		error = null,
		schedule,
		loading,
		busy,
		onRequestRefresh
	}: Props = $props();

	const selection = new KeyedSelection<'all', SnapUpdate>(['all'], (u) => u.name);
	const selected = $derived(selection.sets.all);

	const list = $derived(updates ?? []);
	$effect(() => {
		// Not while the list is being read for the first time: there is nothing to compare with yet.
		if (updates !== null) selection.keepOnly('all', list);
	});

	function toggle(name: string) {
		selection.toggle('all', name);
	}

	function toggleAll() {
		selection.toggleAll('all', list);
	}

	const onItsOwn = $derived(
		schedule.next
			? `snapd refreshes snaps by itself, next at ${schedule.next}. Refreshing here only makes it happen sooner.`
			: 'snapd normally refreshes snaps by itself, on a schedule of its own.'
	);

	export function clearSelection() {
		selection.clear('all');
	}
</script>

<section class="manager" aria-label="Snap">
	{#if !available}
		<p class="empty">Snap is not installed on this system.</p>
	{:else if updates === null}
		<p class="empty">{loading ? 'Asking snapd…' : 'Nothing scanned yet.'}</p>
	{:else if list.length === 0 && error}
		<EmptyState compact icon={RefreshCw} title="The snap scan failed" description={error} />
	{:else if list.length === 0}
		<EmptyState compact icon={Package} title="Up to date" description="Every snap is up to date." />
		<p class="aside">{onItsOwn}</p>
	{:else}
		<UpgradeList scope="snap"
			groups={[
				{
					key: 'all',
					title: 'Ready to refresh',
					caption: onItsOwn,
					lines: list.map((u) => ({
						id: u.name,
						name: u.name,
						to: `${u.version} (revision ${u.revision})`,
						note: u.size
					}))
				}
			]}
			noteLabel="Download"
			{selected}
			onToggle={toggle}
			onToggleGroup={toggleAll}
		/>

		<ActionBar count={selected.size} noun={['snap', 'snaps']}>
			<button
				type="button"
				class="btn btn-sm"
				disabled={busy}
				onclick={() => onRequestRefresh([...selected])}
			>
				Refresh selected…
			</button>
		</ActionBar>
	{/if}
</section>

<style>
	.manager {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		min-width: 0;
	}

	.empty,
	.aside {
		margin: 0;
		padding: var(--space-5) 0;
		text-align: center;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}
</style>
