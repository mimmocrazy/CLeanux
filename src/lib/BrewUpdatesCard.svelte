<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { BrewKind, BrewUpdate } from './types';
	import ActionBar from './ActionBar.svelte';
	import EmptyState from './EmptyState.svelte';
	import UpgradeList from './UpgradeList.svelte';
	import Package from '@lucide/svelte/icons/package';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { KeyedSelection } from './selectionSet.svelte';

	/**
	 * What Homebrew has a newer version of, by the index it last downloaded.
	 *
	 * Two sorts of package, two groups: the same name can exist in both, and brew upgrades them
	 * separately. What cannot be upgraded from here is named under the list, without a tick box
	 * that would lead to a refusal.
	 */
	interface Props {
		available: boolean;
		updates: BrewUpdate[] | null;
		/** Checked before "up to date": a failed scan lists nothing too. */
		error?: string | null;
		loading: boolean;
		busy: boolean;
		onRequestUpgrade: (picked: Record<BrewKind, string[]>) => void;
	}

	const { available, updates, error = null, loading, busy, onRequestUpgrade }: Props = $props();

	const idOf = (u: BrewUpdate) => `${u.kind}:${u.name}`;
	const isOwn = (u: BrewUpdate) => u.kind === 'cask' && u.name.slice(u.name.lastIndexOf('/') + 1) === 'cleanux';

	const list = $derived(updates ?? []);
	const pinned = $derived(list.filter((u) => u.pinned));
	const own = $derived(list.find((u) => isOwn(u) && !u.pinned));
	const ready = $derived(list.filter((u) => !u.pinned && !isOwn(u)));
	const byKind = $derived({
		formula: ready.filter((u) => u.kind === 'formula'),
		cask: ready.filter((u) => u.kind === 'cask')
	});

	const selection = new KeyedSelection<BrewKind, BrewUpdate>(['formula', 'cask'], idOf);
	const selected = $derived(new Set([...selection.sets.formula, ...selection.sets.cask]));

	$effect(() => {
		// Not while the list is being read for the first time: there is nothing to compare with yet.
		if (updates === null) return;
		selection.keepOnly('formula', byKind.formula);
		selection.keepOnly('cask', byKind.cask);
	});

	const picked = (kind: BrewKind) => byKind[kind].filter((u) => selected.has(idOf(u))).map((u) => u.name);

	const groups = $derived(
		[
			{ key: 'formula' as const, title: t('Command-line programs') },
			{ key: 'cask' as const, title: t('Applications and fonts') }
		]
			.map((group) => ({
				...group,
				lines: byKind[group.key].map((u) => ({
					id: idOf(u),
					name: u.name,
					from: u.installed_versions.at(-1) ?? '',
					to: u.new_version
				}))
			}))
			.filter((group) => group.lines.length > 0)
	);
</script>

<section class="manager" aria-label="Homebrew">
	{#if !available}
		<p class="empty">{t('Homebrew is not installed on this system.')}</p>
	{:else if list.length === 0 && error}
		<EmptyState compact icon={RefreshCw} title={t('Homebrew could not be read')} description={error} />
	{:else if updates === null}
		<p class="empty">{loading ? t('Asking Homebrew') : t('Nothing scanned yet.')}</p>
	{:else}
		{#if ready.length === 0}
			<EmptyState compact icon={Package} title={t('Up to date')} description={t('Homebrew has nothing newer in its index.')} />
		{:else}
			<UpgradeList
				scope="brew"
				installed
				{groups}
				{selected}
				onToggle={(id) => selection.toggle(id.startsWith('cask:') ? 'cask' : 'formula', id)}
				onToggleGroup={(key) => selection.toggleAll(key as BrewKind, byKind[key as BrewKind])}
			/>
		{/if}

		{#if own}
			<p class="aside">
				{t('CLeanux {version} is out. Homebrew needs your password for it, so upgrade it in a terminal: {command}', {
					version: own.new_version,
					command: 'brew upgrade --cask cleanux'
				})}
			</p>
		{/if}
		{#if pinned.length > 0}
			<p class="aside">
				{t('Kept at the version you pinned: {names}.', { names: pinned.map((u) => u.name).join(', ') })}
			</p>
		{/if}

		{#if ready.length > 0}
			<ActionBar count={selected.size} noun={['package', 'packages']}>
				<button
					type="button"
					class="btn btn-sm"
					disabled={busy}
					onclick={() => onRequestUpgrade({ formula: picked('formula'), cask: picked('cask') })}
				>
					{t('Upgrade selected…')}
				</button>
			</ActionBar>
		{/if}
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
		padding: var(--space-5) 0;
		text-align: center;
	}

	.empty,
	.aside {
		margin: 0;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}
</style>
