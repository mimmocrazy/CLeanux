<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { Upgrade } from './types';
	import ActionBar from './ActionBar.svelte';
	import EmptyState from './EmptyState.svelte';
	import UpgradeList from './UpgradeList.svelte';
	import PackageCheck from '@lucide/svelte/icons/package-check';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { KeyedSelection } from './selectionSet.svelte';

	/**
	 * Lists the packages `dnf check-update` has a newer version for.
	 *
	 * Unlike {@link AptUpdatesCard}, this is a flat list, not three groups: dnf has no phased
	 * rollout and no held-back concept comparable to apt's dependency-blocked upgrades, so
	 * there is nothing here to sort by. There is also no confirmation preview fetched ahead of
	 * time the way `preview_upgrade` gives apt's `-s` simulation — dnf's own `--assumeno`
	 * dry-run guard runs inside the privileged helper, immediately before it acts, and is never
	 * previewed to this card first. The dialog that opens from here says so.
	 *
	 * `from_version` is always blank: `dnf check-update` never reports the currently-installed
	 * version the way apt's `[upgradable from: …]` tag does. `security` is always `false`: no
	 * second `--security` invocation is made. Both are known limitations, not bugs in this
	 * component.
	 */
	interface Props {
		available: boolean;
		upgrades: Upgrade[] | null;
		/** Set when dnf is available but the scan itself failed — no network, a broken repo.
		 *  Checked even when `upgrades` came back empty, since a failed scan and a genuinely
		 *  up-to-date system both yield `[]`. */
		error?: string | null;
		loading: boolean;
		busy: boolean;
		/** The card applies nothing itself; the parent confirms first. */
		onRequestUpgradeAll: () => void;
		onRequestUpgradeSelected: (names: string[]) => void;
	}

	const {
		available,
		upgrades,
		error = null,
		loading,
		busy,
		onRequestUpgradeAll,
		onRequestUpgradeSelected
	}: Props = $props();

	const selection = new KeyedSelection<'all', Upgrade>(['all'], (u) => u.name);
	const selected = $derived(selection.sets.all);

	const list = $derived(upgrades ?? []);
	$effect(() => {
		// Not while the list is being read for the first time: there is nothing to compare with yet.
		if (upgrades !== null) selection.keepOnly('all', list);
	});

	function toggle(name: string) {
		selection.toggle('all', name);
	}

	function toggleAll() {
		selection.toggleAll('all', list);
	}

	function requestSelected() {
		if (selected.size === 0) return;
		onRequestUpgradeSelected(list.filter((u) => selected.has(u.name)).map((u) => u.name));
	}

	export function clearSelection() {
		selection.clear('all');
	}
</script>

{#snippet upgradeAll()}
	<button type="button" class="btn btn-sm btn-primary" disabled={busy} onclick={onRequestUpgradeAll}>
		{t('Upgrade all…')}
	</button>
{/snippet}

<section class="manager" aria-label={t('dnf, system packages')}>
	{#if !available}
		<p class="empty">{t('dnf is not installed on this system.')}</p>
	{:else if upgrades === null}
		<p class="empty">{loading ? t('Asking dnf…') : t('Nothing scanned yet.')}</p>
	{:else if list.length === 0 && error}
		<EmptyState compact icon={RefreshCw} title={t('The dnf scan failed')} description={error} />
	{:else if list.length === 0}
		<EmptyState
			compact
			icon={PackageCheck}
			title={t('Up to date')}
			description={t('Every package dnf knows about is up to date.')}
		/>
	{:else}
		<UpgradeList scope="dnf"
			groups={[
				{
					key: 'all',
					title: t('Ready to install'),
					lines: list.map((u) => ({ id: u.name, name: u.name, to: u.to_version, note: u.origin })),
					action: upgradeAll
				}
			]}
			noteLabel={t('Source')}
			{selected}
			onToggle={toggle}
			onToggleGroup={toggleAll}
		/>

		<ActionBar count={selected.size} noun={['package', 'packages']}>
			<button type="button" class="btn btn-sm" disabled={busy} onclick={requestSelected}>
				{t('Upgrade selected…')}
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

	.empty {
		margin: 0;
		padding: var(--space-5) 0;
		text-align: center;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}
</style>
