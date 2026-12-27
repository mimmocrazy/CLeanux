<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { plural, listed } from './sentence';
	import { CATEGORY_TITLES, needsAuthentication, type CleanupGroup } from './cleanerItems';
	import { formatBytes } from './format';
	import { toneOfGroup } from './viz/diskModel';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import HoldToDeleteButton from './HoldToDeleteButton.svelte';
	import { keyed } from './keyed';

	/**
	 * The confirmation step before the Cleaner deletes anything.
	 *
	 * Mirrors `TerminateDialog`: every item is listed individually, with its exact size, so
	 * the guiding principle — show what will be touched before touching it — holds here too.
	 *
	 * Phase 61C: one preview for a selection made across the Cleaner's tabs, grouped by category
	 * in the order the deletes will run. The categories that ask for a password come last, and
	 * the dialog says so before the user commits, not after a polkit prompt surprises them.
	 * Each group's own consequence — app data that will not come back, personal files nothing
	 * was checked against — is said once, under the group it belongs to.
	 */
	interface Props {
		/** Already in delete order (`deleteOrder`): the preview lists them as they will run. */
		groups: CleanupGroup[];
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { groups, onCancel, onConfirm }: Props = $props();

	const CONSEQUENCES: Partial<Record<CleanupGroup['category'], string>> = {
		pacman_cache:
			t('Older versions may be unavailable from the repositories. Keep any archive you need for a downgrade.'),
		leftover_app_data:
			t("No currently installed Snap or Flatpak has this name. Deleting it removes that app's settings, saved data and any account sign-in it held — reinstalling the app will not bring this back."),
		large_files:
			t("These are your own files — documents, downloads, media — not cache or leftover app data. Nothing here was checked against what's installed; review the list above carefully before deleting.")
	};

	const itemCount = $derived(groups.reduce((total, group) => total + group.items.length, 0));
	const totalBytes = $derived(
		groups.reduce((total, group) => total + group.items.reduce((sum, item) => sum + item.size_bytes, 0), 0)
	);
	const subtotal = (group: CleanupGroup) => group.items.reduce((sum, item) => sum + item.size_bytes, 0);
	const authenticating = $derived(groups.filter((group) => needsAuthentication(group.category)));
	/** Irreversible personal data earns the hold, the same rule as before the preview was shared. */
	const holdToDelete = $derived(
		groups.some((group) => group.category === 'leftover_app_data' || group.category === 'large_files')
	);
	/** How many and how much, once, in the question itself; the line under it says where from. */
	const title = $derived(
		t('Delete {items}, {size}?', { items: plural(itemCount, 'item', 'items'), size: formatBytes(totalBytes) })
	);
	const summary = $derived(
		groups.length === 1
			? t('From {place}', { place: CATEGORY_TITLES[groups[0].category] })
			: t('From {n} places', { n: groups.length })
	);
</script>

<ConfirmDialogShell {title} {summary} size="wide" {onCancel}>
	<p class="dialog-warning">{t('This cannot be undone.')}</p>

	<!-- One scroller for the whole selection, so a long group cannot push the verbs off screen. -->
	<div class="dialog-list">
		{#each groups as group (group.category)}
			<section class="dialog-group" aria-label={CATEGORY_TITLES[group.category]}>
				{#if groups.length > 1}
					<h3 class="dialog-group-head">
						<i style:background="var(--viz-{toneOfGroup(group.category)})"></i>
						<span>{CATEGORY_TITLES[group.category]}</span>
						<span class="dialog-figure">{formatBytes(subtotal(group))}</span>
					</h3>
				{/if}
				<ul class:under={groups.length > 1}>
					{#each keyed<{ path: string; name: string; size_bytes: number }>(group.items, (item) => item.path) as { key, item } (key)}
						<li>
							<span class="dialog-name">{item.name}</span>
							<span class="dialog-figure">{formatBytes(item.size_bytes)}</span>
						</li>
					{/each}
				</ul>
				{#if CONSEQUENCES[group.category]}
					<p class="dialog-note consequence">{CONSEQUENCES[group.category]}</p>
				{/if}
			</section>
		{/each}
	</div>

	{#if authenticating.length > 0}
		<p class="dialog-note">
			{#if groups.length > authenticating.length}
				{t("You'll be asked to authenticate for {places}: the system owns them, so they are deleted last, after everything else.", {
					places: listed(authenticating.map((group) => CATEGORY_TITLES[group.category].toLowerCase()))
				})}
			{:else}
				{t('This directory is owned by the system, so you will be asked to authenticate.')}
			{/if}
		</p>
	{/if}

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		{#if holdToDelete}
			<HoldToDeleteButton {onConfirm} label={t('Hold to delete')} />
		{:else}
			<button type="button" class="btn btn-destructive" onclick={onConfirm}>{t('Delete')}</button>
		{/if}
	{/snippet}
</ConfirmDialogShell>

<style>
	/* The colour the same category has on the slab and in the list behind the dialog. */
	i {
		align-self: center;
		flex-shrink: 0;
		width: var(--space-3);
		height: var(--space-3);
		border-radius: var(--radius-mark);
	}

	.dialog-group-head > :global(.dialog-figure) {
		margin-left: auto;
	}

	/* A step in from the heading, as in the list behind the dialog. */
	.under {
		padding-left: calc(2 * var(--space-3));
	}

	.consequence {
		padding-bottom: var(--space-3);
		font-size: var(--text-xs);
	}
</style>
