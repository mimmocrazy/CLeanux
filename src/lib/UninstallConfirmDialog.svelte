<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import type { InstalledApp, RemovalCheck } from './types';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import { formatBytes } from './format';
	import { brewRefusal, needsRemovalCheck } from './installedApps';
	import { keyed } from './keyed';

	/**
	 * The confirmation step before Phase 33 uninstalls anything.
	 *
	 * One dialog for every source, since the shape of the decision is the same — this
	 * app is going away — and only the details underneath change: whether authentication is
	 * needed, whether other applications ride along, and whether configuration is left
	 * behind. `needsAuthentication` mirrors `PackageCleanupConfirmDialog`'s own derivation:
	 * true for apt, snap, dnf and pacman (all four go through the privileged helper), true for
	 * a system Flatpak, false for a user one — `~/.local/share/flatpak` is the user's own
	 * directory, so removing from it asks for nothing.
	 *
	 * Phase 63: apt and dnf also remove whatever depends on the package. `removal` is that full
	 * list, and Uninstall stays off until it has been worked out and shown. The other sources
	 * never take anything else along, so they need no check.
	 */
	interface Props {
		app: InstalledApp;
		removal?: RemovalCheck;
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { app, removal = { status: 'checking' }, onCancel, onConfirm }: Props = $props();

	const summary = $derived(
		[app.identifier, app.version, app.size_bytes !== null ? formatBytes(app.size_bytes) : null]
			.filter(Boolean)
			.join(' · ')
	);

	const needsAuthentication = $derived(
		app.source === 'apt' ||
			app.source === 'snap' ||
			app.source === 'dnf' ||
			app.source === 'pacman' ||
			app.installation === 'system'
	);

	const needsCheck = $derived(needsRemovalCheck(app));
	const plan = $derived(needsCheck && removal.status === 'ready' ? removal.plan : null);
	const others = $derived(plan ? plan.packages.filter((name) => !isTarget(name)) : []);
	const blocked = $derived(plan?.blocked ?? brewRefusal(app));
	const canUninstall = $derived(blocked === null && (!needsCheck || plan !== null));

	/** apt leaves the native architecture off (`yelp`); dnf's names carry it (`yelp.x86_64`). */
	function isTarget(name: string): boolean {
		if (app.source === 'dnf') return name.slice(0, name.lastIndexOf('.')) === app.identifier;
		return name === app.identifier || name === app.identifier.split(':')[0];
	}
</script>

<ConfirmDialogShell title={t('Uninstall {name}?', { name: app.name })} {summary} {onCancel}>
	{#if needsCheck && removal.status === 'checking'}
		<p class="dialog-note" role="status">{t('Checking what else would be removed…')}</p>
	{:else if needsCheck && removal.status === 'failed'}
		<p class="dialog-warning" role="alert">{t('What this would remove could not be worked out, so it cannot be uninstalled from here.')}</p>
		<p class="dialog-note">{tb(removal.reason)}</p>
	{:else if blocked}
		<p class="dialog-warning" role="alert">{t('CLeanux will not uninstall this.')}</p>
		<p class="dialog-note">{tb(blocked)}</p>
	{:else}
		<p class="dialog-warning">{t('This cannot be undone.')}</p>
	{/if}

	{#if others.length > 0}
		<p class="dialog-note">
			{tn(others.length, '{n} other package needs it and goes with it:', '{n} other packages need it and go with it:')}
		</p>
		<ul class="dialog-list" aria-label={t('Packages removed with it')}>
			{#each keyed(others, (name) => name) as { key, item: name } (key)}
				<li><span class="dialog-name dialog-mono">{name}</span></li>
			{/each}
		</ul>
	{/if}

	{#if app.shares_package_with.length > 0}
		<p class="dialog-note">
			{tn(
				app.shares_package_with.length,
				'This package also backs one other application, which will be removed along with it:',
				'This package also backs {n} other applications, which will be removed along with it:'
			)}
		</p>
		<ul class="dialog-list">
			{#each keyed(app.shares_package_with, (name) => name) as { key, item: name } (key)}
				<li><span class="dialog-name">{name}</span></li>
			{/each}
		</ul>
	{/if}

	{#if app.source === 'apt'}
		<p class="dialog-note">
			{t('Configuration files are left behind — see Cleaner → Configs to remove them separately.')}
		</p>
	{:else if app.source === 'snap'}
		<p class="dialog-note">{t("The snap's data is removed along with it.")}</p>
	{:else if app.source === 'dnf'}
		<p class="dialog-note">
			{t('Settings files you changed in /etc are kept, with')} <span class="dialog-mono">.rpmsave</span> {t('added to their name. The others go with the package.')}
		</p>
	{:else if app.source === 'pacman'}
		<p class="dialog-note">
			{t('Settings files you changed in /etc are kept, with')} <span class="dialog-mono">.pacsave</span> {t('added to their name. The others go with the package.')}
		</p>
	{:else if app.brew && !blocked}
		{#if app.brew.versions.length > 1}
			<p class="dialog-note">{t('Every installed version goes: {versions}.', { versions: app.brew.versions.join(', ') })}</p>
		{/if}
		<p class="dialog-note">{t('What it saved in your home folder stays, and so do the packages Homebrew installed for it.')}</p>
	{/if}

	{#if needsAuthentication}
		<p class="dialog-note">{t('You will be asked to authenticate.')}</p>
	{:else if app.brew}
		<p class="dialog-note">{t('Homebrew’s folder is yours, so you will not be asked to authenticate.')}</p>
	{:else}
		<p class="dialog-note">
			{t('This is in your own home folder, so you will not be asked to authenticate.')}
		</p>
	{/if}

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		<button type="button" class="btn btn-destructive" disabled={!canUninstall} onclick={onConfirm}>
			{others.length > 0 && !blocked ? t('Uninstall {n} packages', { n: others.length + 1 }) : t('Uninstall')}
		</button>
	{/snippet}
</ConfirmDialogShell>
