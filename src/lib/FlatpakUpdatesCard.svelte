<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { FlatpakUpdate } from './types';
	import EmptyState from './EmptyState.svelte';
	import UpgradeList, { type UpgradeLine } from './UpgradeList.svelte';
	import Boxes from '@lucide/svelte/icons/boxes';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';

	/**
	 * Lists Flatpak refs with an update available, split by installation.
	 *
	 * The split is the point: the user installation is the user's own, and updating it needs
	 * no authentication at all. Only the system installation raises a prompt. Merging the two
	 * behind one button would ask for a password the operation may not need.
	 */
	interface Props {
		available: boolean;
		updates: FlatpakUpdate[] | null;
		/** Set when Flatpak is available but `flatpak remote-ls --updates` itself failed. Checked
		 *  even when `updates` came back empty, since a failed scan and a genuinely up-to-date
		 *  installation both yield `[]`. Optional so callers built before this field existed
		 *  still typecheck; treated the same as `null`. */
		error?: string | null;
		loading: boolean;
		busy: boolean;
		onRequestUpdateUser: () => void;
		onRequestUpdateSystem: () => void;
	}

	const {
		available,
		updates,
		error = null,
		loading,
		busy,
		onRequestUpdateUser,
		onRequestUpdateSystem
	}: Props = $props();

	const list = $derived(updates ?? []);
	const user = $derived(list.filter((u) => u.installation === 'user'));
	const system = $derived(list.filter((u) => u.installation === 'system'));

	const line = (update: FlatpakUpdate): UpgradeLine => ({
		id: update.reference + update.branch,
		name: update.reference,
		to: update.version,
		note: update.branch
	});
</script>

{#snippet updateUser()}
	<button type="button" class="btn btn-sm" disabled={busy} onclick={onRequestUpdateUser}>
		{t('Update yours…')}
	</button>
{/snippet}

{#snippet updateSystem()}
	<button type="button" class="btn btn-sm" disabled={busy} onclick={onRequestUpdateSystem}>
		{t('Update system apps…')}
	</button>
{/snippet}

<section class="manager" aria-label="Flatpak">
	{#if !available}
		<p class="empty">{t('Flatpak is not installed on this system.')}</p>
	{:else if updates === null}
		<p class="empty">{loading ? t('Asking flatpak…') : t('Nothing scanned yet.')}</p>
	{:else if list.length === 0 && error}
		<EmptyState compact icon={RefreshCw} title={t('The Flatpak scan failed')} description={error} />
	{:else if list.length === 0}
		<EmptyState
			compact
			icon={Boxes}
			title={t('Up to date')}
			description={t('Every Flatpak app and runtime is up to date.')}
		/>
	{:else}
		<!-- Two installations, two verbs, never merged: the user one needs no password, and
		     one button for both would ask for a password it may not need. -->
		<UpgradeList scope="flatpak"
			groups={[
				{
					key: 'user',
					title: t('Your installation'),
					caption: user.length === 0 ? t('Nothing to update here.') : t('Only for you: no authentication needed.'),
					lines: user.map(line),
					action: user.length === 0 ? undefined : updateUser
				},
				{
					key: 'system',
					title: t('System installation'),
					caption: system.length === 0 ? t('Nothing to update here.') : t('For everyone on this machine: asks you to authenticate.'),
					lines: system.map(line),
					action: system.length === 0 ? undefined : updateSystem
				}
			]}
			noteLabel={t('Branch')}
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
