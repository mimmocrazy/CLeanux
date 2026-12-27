<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { Upgrade } from './types';
	import { isPhased, isReady, phasedPercent } from './types';
	import ActionBar from './ActionBar.svelte';
	import EmptyState from './EmptyState.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import UpgradeList, { type UpgradeGroup, type UpgradeLine } from './UpgradeList.svelte';
	import PackageCheck from '@lucide/svelte/icons/package-check';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { KeyedSelection } from './selectionSet.svelte';

	/**
	 * Lists the packages apt has a newer version for — in three groups, never as one number.
	 *
	 * This card exists in the shape it does because of what reconnaissance found on the
	 * development machine: `apt list --upgradable` said two packages, and `apt-get -s upgrade`
	 * would have installed none of them. Both were held by Ubuntu's phased rollout. A card
	 * that showed "2 updates available" and then reported "nothing was upgraded" would look
	 * broken; one that forced them through would be overriding a safety mechanism Ubuntu put
	 * there deliberately, without saying so.
	 *
	 * So:
	 *
	 * - **Ready** — pressing "Upgrade all" installs these.
	 * - **Phased** — Ubuntu is rolling this version out gradually and this machine is not in
	 *   the cohort yet. The percentage is apt's own figure.
	 * - **Held back** — apt declined for another reason, usually a new dependency that
	 *   `apt upgrade` is not allowed to add.
	 *
	 * Selecting a phased package individually *does* install it, ahead of the rollout. That is
	 * offered rather than hidden, and it is labelled where it happens.
	 */
	interface Props {
		available: boolean;
		upgrades: Upgrade[] | null;
		/** Set when apt is available but the scan itself failed — a held lock, a broken
		 *  sources.list. Checked even when `upgrades` came back empty, since a failed scan and
		 *  a genuinely up-to-date system both yield `[]`. Optional so callers built before this
		 *  field existed still typecheck; treated the same as `null`. */
		error?: string | null;
		loading: boolean;
		busy: boolean;
		/** The card applies nothing itself; the parent previews and confirms first. */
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
	const ready = $derived(list.filter((u) => isReady(u.status)));
	const phased = $derived(list.filter((u) => isPhased(u.status)));
	const heldBack = $derived(list.filter((u) => !isReady(u.status) && !isPhased(u.status)));
	const selectedPhased = $derived(phased.filter((u) => selected.has(u.name)));

	function toggle(name: string) {
		selection.toggle('all', name);
	}

	const line = (upgrade: Upgrade, note = upgrade.origin): UpgradeLine => ({
		id: upgrade.name,
		name: upgrade.name,
		from: upgrade.from_version,
		to: upgrade.to_version,
		security: upgrade.security,
		note,
		percent: phasedPercent(upgrade.status)
	});

	const rolledOut = (upgrade: Upgrade) =>
		phasedPercent(upgrade.status) === null
			? t('rollout in progress')
			: t('rolled out to {n}%', { n: phasedPercent(upgrade.status) ?? 0 });

	/** "Ready" is always there: it is where the button is, and an empty one says why it is off. */
	const groups = $derived.by(() => {
		const shown: (UpgradeGroup & { items: Upgrade[] })[] = [
			{
				key: 'ready',
				title: t('Ready to install'),
				items: ready,
				lines: ready.map((u) => line(u)),
				caption: ready.length === 0 ? t('Nothing right now. The updates below are waiting, each for its own reason.') : undefined,
				action: upgradeAll
			},
			{
				key: 'phased',
				title: t('Being rolled out gradually'),
				items: phased,
				lines: phased.map((u) => line(u, rolledOut(u))),
				caption:
					t('Ubuntu has not reached this machine with these yet, so upgrading everything will not install them. Selecting one does, ahead of the rollout.')
			},
			{
				key: 'held',
				title: t('Held back by apt'),
				items: heldBack,
				lines: heldBack.map((u) => line(u)),
				caption: heldNote
			}
		];
		return shown.filter((group) => group.key === 'ready' || group.items.length > 0);
	});

	/**
	 * Selects or clears every package in one group, leaving the other two groups' selections
	 * untouched — all three groups share one `'all'` key, and `toggleAll` only adds/removes the
	 * ids in the group passed to it, so a different group's selection is never disturbed.
	 */
	function toggleGroup(key: string) {
		selection.toggleAll('all', groups.find((group) => group.key === key)?.items ?? []);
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
	<button
		type="button"
		class="btn btn-sm btn-primary"
		disabled={ready.length === 0 || busy}
		onclick={onRequestUpgradeAll}
	>
		{t('Upgrade all ready…')}
	</button>
{/snippet}

{#snippet heldNote()}
	{t('Usually they need a package that was not there before, and CLeanux does not add one from a list. To go ahead, run')}
	<code>sudo apt full-upgrade</code>
	{t('in a terminal and read what it proposes.')}
{/snippet}

<section class="manager" aria-label={t('apt, system packages')}>
	{#if !available}
		<p class="empty">{t('apt is not installed on this system.')}</p>
	{:else if upgrades === null}
		<p class="empty">{loading ? t('Asking apt…') : t('Nothing scanned yet.')}</p>
	{:else if list.length === 0 && error}
		<EmptyState compact icon={RefreshCw} title={t('The apt scan failed')} description={error} />
	{:else if list.length === 0}
		<EmptyState
			compact
			icon={PackageCheck}
			title={t('Up to date')}
			description={t('Every package apt knows about is up to date.')}
		/>
	{:else}
		<UpgradeList scope="apt" {groups} installed noteLabel={t('Source')} {selected} onToggle={toggle} onToggleGroup={toggleGroup} />

		{#if selectedPhased.length > 0}
			<StatusCallout
				tone="warn"
				title={selectedPhased.length === 1
					? t('{names} is still being rolled out.', { names: selectedPhased[0].name })
					: t('{names} are still being rolled out.', { names: selectedPhased.map((u) => u.name).join(', ') })}
				message={selectedPhased.length === 1
					? t('Installing it now puts this machine ahead of that rollout.')
					: t('Installing them now puts this machine ahead of that rollout.')}
			/>
		{/if}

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
