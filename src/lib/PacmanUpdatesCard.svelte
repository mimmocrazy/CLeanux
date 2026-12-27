<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { Upgrade } from './types';
	import EmptyState from './EmptyState.svelte';
	import UpgradeList from './UpgradeList.svelte';
	import PackageCheck from '@lucide/svelte/icons/package-check';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';

	/**
	 * Lists the packages `pacman -Qu` has a newer version for.
	 *
	 * Unlike {@link DnfUpdatesCard}, there is no "Upgrade selected" here at all: pacman has no
	 * `UpgradePacmanPackages { names }` action, since upgrading a subset of packages against a
	 * freshly-synced database is Arch's own documented "partial upgrade" hazard. The only
	 * upgrade path this app offers is all-or-nothing (`pacman -Su`), so there is nothing for a
	 * checkbox column to select into.
	 *
	 * `from_version` is real here (unlike dnf's always-blank field): `pacman -Qu`'s
	 * `<name> <old> -> <new>` rows report the currently-installed version directly. `origin`
	 * has no equivalent in this output and is always blank. `security` is always `false`: no
	 * separate advisory feed is checked.
	 *
	 * The refresh button is with the other facts about this machine, in {@link UpdatesView}, and
	 * carries the partial-upgrade warning every time it is shown, not just once — refreshing pacman's repository databases without soon upgrading
	 * everything is Arch's own documented hazard, and this app does not chain the two silently.
	 */
	interface Props {
		available: boolean;
		upgrades: Upgrade[] | null;
		/** Set when pacman is available but the scan itself failed — no network, a stale or
		 *  missing sync database. Checked even when `upgrades` came back empty, since a failed
		 *  scan and a genuinely up-to-date system both yield `[]`. */
		error?: string | null;
		loading: boolean;
		busy: boolean;
		/** The card applies nothing itself; the parent confirms first. */
		onRequestUpgradeAll: () => void;
	}

	const {
		available,
		upgrades,
		error = null,
		loading,
		busy,
		onRequestUpgradeAll
	}: Props = $props();

	const list = $derived(upgrades ?? []);
</script>

{#snippet upgradeAll()}
	<button type="button" class="btn btn-sm btn-primary" disabled={busy} onclick={onRequestUpgradeAll}>
		{t('Upgrade all…')}
	</button>
{/snippet}

<section class="manager" aria-label={t('pacman, system packages')}>
	{#if !available}
		<p class="empty">{t('pacman is not installed on this system.')}</p>
	{:else if upgrades === null}
		<p class="empty">{loading ? t('Asking pacman…') : t('Nothing scanned yet.')}</p>
	{:else if list.length === 0 && error}
		<EmptyState compact icon={RefreshCw} title={t('The pacman scan failed')} description={error} />
	{:else if list.length === 0}
		<EmptyState
			compact
			icon={PackageCheck}
			title={t('Up to date')}
			description={t('Every package pacman knows about is up to date.')}
		/>
	{:else}
		<UpgradeList scope="pacman"
			groups={[
				{
					key: 'all',
					title: t('Ready to install'),
					caption: t('pacman installs all of them together: upgrading only some is not supported by Arch.'),
					lines: list.map((u) => ({ id: u.name, name: u.name, from: u.from_version, to: u.to_version })),
					action: upgradeAll
				}
			]}
			installed
		/>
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
