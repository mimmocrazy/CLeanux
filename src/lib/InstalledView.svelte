<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import { invoke } from '@tauri-apps/api/core';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import { onMount } from 'svelte';

	import AppIcon from './AppIcon.svelte';
	import AppMosaic from './AppMosaic.svelte';
	import FootnoteBand from './FootnoteBand.svelte';
	import Loader from './Loader.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import UninstallConfirmDialog from './UninstallConfirmDialog.svelte';
	import { formatBytes } from './format';
	import { brewRefusal, filterInstalled, needsRemovalCheck, sourceLabel, type SourceFilter } from './installedApps';
	import { reducedMotion } from './spring';
	import { brewAppsScan, ensureScanned, installedAppsScan, installedAppsSoFar, packageManagers, refreshFilesystems, unreadAppsScan, type ScanStore } from './stores/scans.svelte';
	import { toasts } from './toasts.svelte';
	import type { InstalledApp, ManagerAvailability, RemovalCheck, RemovalPlan } from './types';
	import { gradual } from './gradual.svelte';
	import { keyed } from './keyed';

	/**
	 * Phase 61C — Applications › Installed: every application apt, snap, Flatpak, dnf and pacman
	 * know about, as ruled rows. It moved here from Cleaner › Apps: an installed application is
	 * something you have, not something left behind, so it sits beside what is running.
	 *
	 * Phase 33's rule still holds — there is no bulk selection. Removing an application is a
	 * decision about that one thing, so each row offers its own "Uninstall…", revealed on hover or
	 * focus, and it only ever opens the confirmation; nothing is removed from this list directly.
	 *
	 * Search and the source filter live in the page header (the shell owns them, so they stay put
	 * while the list scrolls); this view reads them as props and keeps the sort, which is a column
	 * head like Running's.
	 */
	interface Props {
		search?: string;
		source?: SourceFilter;
	}

	const { search = '', source = 'all' }: Props = $props();

	let sortBy = $state<'name' | 'size'>('name');
	let pending = $state<InstalledApp | null>(null);
	let removal = $state<RemovalCheck>({ status: 'checking' });
	/** The application under the pointer, in the picture or in the table: both light it. */
	let hot = $state<string | null>(null);
	let table = $state<HTMLTableElement | null>(null);

	const apps = $derived(installedAppsSoFar());
	const matching = $derived(filterInstalled(apps ?? [], search, source));
	const shown = $derived(
		[...matching].sort((a, b) =>
			sortBy === 'size' ? (b.size_bytes ?? -1) - (a.size_bytes ?? -1) : a.name.localeCompare(b.name)
		)
	);
	const rows = gradual(() => shown.length);
	const anyManager = $derived(
		packageManagers.dpkg || packageManagers.dnf || packageManagers.pacman || packageManagers.snap || packageManagers.flatpak || packageManagers.brew
	);

	/** These two answer through a service or a program that can fail; the rest are read from files. */
	const canBeUnread = $derived(packageManagers.snap || packageManagers.flatpak);

	onMount(async () => {
		if (!packageManagers.probed) {
			try {
				packageManagers.record(await invoke<ManagerAvailability>('package_managers_available'));
			} catch (cause) {
				// "We could not tell" is what `false` already renders as; say why, and go on.
				toasts.error(tb(cause));
			}
		}
		// Gated on real availability: a machine with none of the five has nothing to ask.
		if (anyManager) void ensureScanned(installedAppsScan, 'scan_installed_apps');
		if (packageManagers.brew) void ensureScanned(brewAppsScan, 'scan_brew_apps');
		if (canBeUnread) void ensureScanned(unreadAppsScan, 'unread_app_sources');
	});

	/**
	 * The header's Refresh, and "Try again" after a failed scan. `pending` is raised here too, so
	 * the header's icon shows the re-read; a failure over a list already on screen keeps that list
	 * and says so in a toast, rather than swapping it for an error.
	 */
	export async function rescan() {
		await Promise.all([rescanSystem(), packageManagers.brew && rescanBrew(), canBeUnread && rescanUnread()]);
	}

	const rescanSystem = () => readAgain(installedAppsScan, 'scan_installed_apps');
	const rescanBrew = () => readAgain(brewAppsScan, 'scan_brew_apps');
	const rescanUnread = () => readAgain(unreadAppsScan, 'unread_app_sources');

	async function readAgain<T>(scan: ScanStore<T>, command: string) {
		const token = scan.begin();
		scan.pending = true;
		scan.error = null;
		try {
			scan.set(await invoke<T>(command), token);
		} catch (cause) {
			if (!scan.current(token)) return;
			if (scan.result === null) scan.error = tb(cause);
			else toasts.error(tb(cause));
		} finally {
			if (scan.current(token)) scan.pending = false;
		}
	}

	/** Two sizes make a comparison; one tile filling the field says nothing. */
	const pictured = $derived((apps ?? []).filter((app) => (app.size_bytes ?? 0) > 0).length > 1);

	/** A tile was pressed: brings its row into view and puts the keyboard on what it can do. */
	function find(id: string) {
		const row = [...(table?.rows ?? [])].find((tr) => tr.dataset.app === id);
		row?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
		row?.querySelector<HTMLButtonElement>('.row-verbs button')?.focus({ preventScroll: true });
	}

	/** Opens the confirmation at once, then fills in what else would go with the application. */
	async function askUninstall(app: InstalledApp) {
		pending = app;
		removal = { status: 'checking' };
		if (!needsRemovalCheck(app)) return;

		let answer: RemovalCheck;
		try {
			const plan = await invoke<RemovalPlan>('preview_uninstall', { source: app.source, selector: app.identifier });
			answer = { status: 'ready', plan };
		} catch (cause) {
			answer = { status: 'failed', reason: tb(cause) };
		}
		// The dialog may have been closed, or opened again for another application, meanwhile.
		if (pending === app) removal = answer;
	}

	async function confirmUninstall() {
		const app = pending;
		if (!app) return;
		const plan = removal.status === 'ready' ? removal.plan : null;
		// The button is off until the list is on screen; nothing is sent without it either way.
		if (needsRemovalCheck(app) && (plan === null || plan.blocked !== null)) return;
		if (brewRefusal(app) !== null) return;
		pending = null;

		try {
			toasts.success(await invoke<string>(uninstallCommand(app), uninstallArgs(app, plan?.packages ?? [])));
			await (app.source === 'brew' ? rescanBrew() : rescanSystem());
			void refreshFilesystems();
		} catch (cause) {
			toasts.error(tb(cause));
		}
	}

	function uninstallCommand(app: InstalledApp): string {
		switch (app.source) {
			case 'apt':
				return 'uninstall_apt_package';
			case 'snap':
				return 'uninstall_snap';
			case 'flatpak':
				return app.installation === 'user' ? 'uninstall_flatpak_user' : 'uninstall_flatpak_system';
			case 'dnf':
				return 'uninstall_dnf_package';
			case 'pacman':
				return 'uninstall_pacman_package';
			case 'brew':
				return 'uninstall_brew_package';
		}
	}

	function uninstallArgs(app: InstalledApp, confirmedRemovals: string[]): Record<string, unknown> {
		switch (app.source) {
			case 'apt':
			case 'dnf':
				return { selector: app.identifier, confirmedRemovals };
			case 'snap':
				return { name: app.identifier };
			case 'flatpak':
				return { appId: app.identifier };
			case 'brew':
				return { kind: app.brew?.kind, name: app.identifier, versions: app.brew?.versions ?? [] };
			default:
				return { selector: app.identifier };
		}
	}

	/** Flatpak has two installations, and which one decides whether removing it asks for a password. */
	function origin(app: InstalledApp): string {
		if (app.source !== 'flatpak') return sourceLabel(app.source);
		return `Flatpak · ${app.installation === 'user' ? t('yours') : t('system')}`;
	}

	function sortState(column: 'name' | 'size'): 'ascending' | 'descending' | 'none' {
		if (sortBy !== column) return 'none';
		return column === 'size' ? 'descending' : 'ascending';
	}

	const notes = [
		{
			mark: '1',
			text: t('Size is what the package manager reports as installed. Some sources report none, and those rows show a dash rather than a guess.')
		},
		{
			mark: '',
			text: t('Uninstalling removes the application itself. apt leaves its configuration files behind, for Cleaner › Configs to handle separately.')
		}
	];
</script>

<section class="installed">
	{#if apps === null && installedAppsScan.error}
		<StatusCallout tone="error" title={t('The installed applications could not be read')} message={installedAppsScan.error} onRetry={rescan} />
	{:else if apps === null && packageManagers.probed && !anyManager}
		<p class="empty">{t('None of apt, dnf, pacman, snap, Flatpak or Homebrew is on this system, so there is nothing to list.')}</p>
	{:else if apps === null || (apps.length === 0 && brewAppsScan.pending)}
		<Loader label={t('Reading installed applications')} />
	{:else}
		{#if brewAppsScan.error}
			<StatusCallout tone="error" title={t('Homebrew could not be read')} message={brewAppsScan.error} onRetry={rescanBrew} />
		{/if}
		{#each keyed(unreadAppsScan.result ?? [], ({ source }) => source) as { key, item: { source, reason } } (key)}
			<StatusCallout tone="error" title={t('{source} could not be read', { source: sourceLabel(source) })} message={tb(reason)} onRetry={rescan} />
		{/each}
		{#if pictured}
			<div class="picture">
				<AppMosaic apps={matching} {hot} onHot={(id) => (hot = id)} onPick={find} />
			</div>
		{/if}
		<div class="table-card bleed">
			<table class="list" bind:this={table}>
				<thead>
					<tr>
						<th class="name-cell" aria-sort={sortState('name')}>
							<button type="button" class="sort spec-label" class:active={sortBy === 'name'} onclick={() => (sortBy = 'name')}>
								{t('Name')}
								{#if sortBy === 'name'}<ArrowUp size={12} strokeWidth={2} aria-hidden="true" />{/if}
							</button>
						</th>
						<th class="source-cell spec-label">{t('Source')}</th>
						<th class="version-cell spec-label">{t('Version')}</th>
						<th class="num" aria-sort={sortState('size')}>
							<button type="button" class="sort spec-label" class:active={sortBy === 'size'} onclick={() => (sortBy = 'size')}>
								{#if sortBy === 'size'}<ArrowDown size={12} strokeWidth={2} aria-hidden="true" />{/if}
								{t('Size')}<sup>1</sup>
							</button>
						</th>
						<th class="actions"><span class="visually-hidden">{t('Actions')}</span></th>
					</tr>
				</thead>
				<tbody>
					{#each keyed(shown.slice(0, rows.room), (app) => app.id) as { key, item: app } (key)}
						<tr
							data-app={app.id}
							class:hot={hot === app.id}
							onpointerenter={() => (hot = app.id)}
							onpointerleave={() => (hot = null)}
						>
							<td class="name-cell">
								<span class="name">
									<AppIcon src={app.icon_data_uri} name={app.name} colorKey={app.id} size={24} />
									<span class="app-name">{app.name}</span>
									{#if app.brew?.description}<span class="about" title={app.brew.description}>{app.brew.description}</span>{:else if app.identifier !== app.name}<span class="identifier" title={app.identifier}>{app.identifier}</span>{/if}
								</span>
							</td>
							<td class="source-cell"><span class="origin">{origin(app)}</span></td>
							<td class="version-cell"><span class="version">{app.version ?? '—'}</span></td>
							<td class="num">
								<span class="figure" class:unknown={app.size_bytes === null}>
									{app.size_bytes === null ? '—' : formatBytes(app.size_bytes)}
								</span>
							</td>
							<td class="actions">
								<span class="row-verbs">
									<button type="button" class="btn btn-sm btn-ghost" aria-label={t('Uninstall {name}…', { name: app.name })} onclick={() => askUninstall(app)}>{t('Uninstall…')}</button>
								</span>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>

			{#if shown.length === 0}
				<p class="empty">
					{apps.length === 0
						? t('No source answered with any application — that is unusual, and may mean one failed to answer.')
						: t('Nothing matches the current search and source.')}
				</p>
			{/if}
		</div>

		<FootnoteBand {notes} />
	{/if}
</section>

{#if pending}
	<UninstallConfirmDialog app={pending} {removal} onCancel={() => (pending = null)} onConfirm={confirmUninstall} />
{/if}

<style>
	.installed {
		container: installed / inline-size;
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
	}

	.picture {
		height: clamp(9rem, 30vh, 17rem);
	}

	/* Separate borders, not collapsed: a collapsed border stays behind when its cell sticks. */
	.list {
		width: 100%;
		border-collapse: separate;
		border-spacing: 0;
		table-layout: fixed;
	}

	th {
		position: sticky;
		top: calc(-1 * var(--scroll-inset-top, 0px));
		z-index: var(--z-sticky);
		height: var(--row-height-compact);
		padding: 0 var(--space-3);
		text-align: left;
		background: var(--color-canvas);
		white-space: nowrap;
		font-weight: inherit;
	}

	th sup {
		margin-left: var(--space-1);
	}

	/* A fixed line box, so a sorted head sits on the same baseline as its plain neighbours. */
	.sort {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		height: var(--space-5);
		padding: 0;
		line-height: 1;
		border: 0;
		background: transparent;
		cursor: pointer;
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.sort:hover,
	.sort.active {
		color: var(--color-ink);
	}

	td {
		height: var(--row-height);
		padding: 0 var(--space-3);
		font-size: var(--text-base);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* The outer cells keep the text on the headline's own edge; the wash runs past it. */
	th:first-child,
	td:first-child {
		padding-left: var(--bleed);
	}

	th:last-child,
	td:last-child {
		padding-right: var(--bleed);
	}

	.name-cell {
		width: auto;
	}

	.source-cell {
		width: 9rem;
	}

	.version-cell {
		width: 11rem;
	}

	.num {
		width: 7rem;
		text-align: right;
	}

	.actions {
		width: 7.5rem;
		text-align: right;
	}

	tbody td {
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	tbody tr:hover td,
	tbody tr.hot td {
		background-color: var(--color-row-wash);
	}

	td:first-child {
		border-radius: var(--radius-md) 0 0 var(--radius-md);
	}

	td:last-child {
		border-radius: 0 var(--radius-md) var(--radius-md) 0;
	}

	.name {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
	}

	.name :global(.app-icon) {
		flex-shrink: 0;
	}

	.app-name {
		flex-shrink: 0;
		max-width: 60%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-ink);
		font-weight: var(--font-weight-medium);
	}

	/* What a command-line program is for: its name alone seldom says. */
	.about {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	/* What the uninstaller acts on, and what tells two rows with the same name apart. */
	.identifier {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
	}

	.origin {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.version {
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.figure {
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
		color: var(--color-ink);
		user-select: text;
	}

	.figure.unknown {
		color: var(--color-ink-faint);
	}

	.row-verbs {
		display: inline-flex;
		align-items: center;
	}

	/* Always there, and quiet: what a row can do is not a secret kept until the pointer finds it. */
	.row-verbs .btn {
		color: var(--color-ink-muted);
		transition: color var(--motion-fast) var(--ease-standard);
	}

	tr:hover .row-verbs .btn,
	tr:focus-within .row-verbs .btn {
		color: var(--color-ink);
	}

	.empty {
		margin: 0;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}

	.table-card .empty {
		padding: var(--space-6) var(--bleed);
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	/* A narrow window keeps name, size and the verb; the version goes first, then the source. */
	@container installed (max-width: 52rem) {
		/* Not `display: none`: WebKit goes on counting a removed column in the table's least width,
		   and the list then runs past a window made smaller. */
		.version-cell {
			width: 1px;
			padding: 0;
			overflow: hidden;
			visibility: hidden;
		}

		.app-name {
			white-space: normal;
			overflow-wrap: break-word;
		}
	}

	@container installed (max-width: 38rem) {
		.source-cell {
			width: 1px;
			padding: 0;
			overflow: hidden;
			visibility: hidden;
		}

		.identifier,
		.about {
			display: none;
		}

		.app-name {
			flex-shrink: 1;
			max-width: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		tbody td,
		.row-verbs .btn {
			transition: none;
		}
	}
</style>
