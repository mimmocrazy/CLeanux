<script lang="ts">
	import { t } from './i18n/index.svelte';
	import AppIcon from './AppIcon.svelte';
	import Badge from './Badge.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { appliesToDesktop, filterAutostart } from './startupItems';
	import type { AutostartEntry, AutostartSource } from './types';
	import { keyed } from './keyed';

	/**
	 * The `.desktop` entries the desktop environment runs at login, as ruled rows.
	 *
	 * `Exec=` is shown verbatim on every row. It is the only place in this app where the literal
	 * command line is on screen, and it is here because "what actually runs when I log in" is
	 * precisely the question this list exists to answer — a friendly name would be a worse
	 * answer, not a kinder one.
	 *
	 * An entry restricted to a different desktop (`OnlyShowIn`/`NotShowIn`) is listed rather than
	 * filtered out, marked as not applying to this session, because the file is really there and
	 * hiding it would leave the list quietly incomplete.
	 *
	 * Phase 61C: one status pill per row (enabled or disabled), the rest as quiet words with their
	 * reason on hover. The guessed "High/Medium/Low Impact" pill is gone: it was read off a few
	 * words in the command line (`electron`, `slack`…), which is a guess wearing a measurement's
	 * clothes — the same thing `UnitsList` has always refused to invent.
	 */
	interface Props {
		entries: AutostartEntry[];
		/** Set when the autostart scan itself failed — a permissions error, a broken directory.
		 *  Checked even when `entries` is empty, since a failed scan and a machine with no login
		 *  items both yield `[]`. */
		error?: string | null;
		/** `XDG_CURRENT_DESKTOP`, used only to mark entries that do not apply here. */
		desktop: string;
		/** The page header's search; matches the name and the command. */
		search?: string;
		onRequestChange: (entry: AutostartEntry, enable: boolean) => void;
	}

	const { entries, error = null, desktop, search = '', onRequestChange }: Props = $props();

	const SOURCES: Record<AutostartSource, { label: string; title: string }> = {
		system: { label: t('System'), title: t('From /etc/xdg/autostart, installed by the distribution or an application.') },
		user: { label: t('Yours'), title: t('Your own entry in ~/.config/autostart.') },
		shadowed: { label: t('Your copy'), title: t('Your copy in ~/.config/autostart overrides the system one.') }
	};

	const shown = $derived(filterAutostart(entries, search));
</script>

{#if entries.length === 0 && error}
	<StatusCallout tone="error" title={t('The login items scan failed')} message={error} />
{:else if entries.length === 0}
	<p class="empty">{t('Nothing runs at login on this machine.')}</p>
{:else}
	<div class="table-card bleed">
		<table class="list">
			<thead>
				<tr>
					<th class="name-cell spec-label">{t('Name')}</th>
					<th class="source-cell spec-label">{t('Source')}</th>
					<th class="status-cell spec-label">{t('Status')}</th>
					<th class="actions"><span class="visually-hidden">{t('Actions')}</span></th>
				</tr>
			</thead>
			<tbody>
				{#each keyed(shown, (entry) => entry.id) as { key, item: entry } (key)}
					{@const applies = appliesToDesktop(entry, desktop)}
					<tr class="entry" class:off={entry.hidden}>
						<td class="name-cell">
							<span class="name">
								<AppIcon src={entry.icon_data_uri} name={entry.name} colorKey={entry.id} size={24} />
								<span class="stack">
									<span class="app-name">{entry.name}</span>
									<code class="exec" title={entry.exec || undefined}>{entry.exec || t('(no Exec= line)')}</code>
								</span>
							</span>
						</td>
						<td class="source-cell">
							<span class="origin" title={SOURCES[entry.source].title}>{SOURCES[entry.source].label}</span>
						</td>
						<td class="status-cell">
							<span class="status">
								<Badge label={entry.hidden ? t('disabled') : t('enabled')} dot={entry.hidden ? 'idle' : undefined} />
								{#if entry.no_display}
									<span class="qualifier" title={t('Runs without showing a window (NoDisplay=true).')}>{t('no window')}</span>
								{/if}
								{#if !applies}
									<span
										class="qualifier"
										title={t('Only runs in {desktops} — this session reports itself as {desktop}.', {
											desktops: entry.only_show_in.join(', ') || t('another desktop'),
											desktop: desktop || t('no desktop')
										})}
										>{t('other desktop')}</span
									>
								{/if}
							</span>
						</td>
						<!--
							A button, not a switch, and `Switch.svelte`'s own doc comment says why: this opens a
							confirmation dialog, and a switch that flips, raises a dialog and springs back on
							cancel is a control lying about what it just did.
						-->
						<td class="actions">
							<span class="row-verbs">
								<button
									type="button"
									class="btn btn-sm btn-ghost"
									aria-label="{entry.hidden ? t('Enable') : t('Disable')} {entry.name}…"
									onclick={() => onRequestChange(entry, entry.hidden)}
								>
									{entry.hidden ? t('Enable…') : t('Disable…')}
								</button>
							</span>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>

		{#if shown.length === 0}
			<p class="empty">{t('Nothing matches the current search.')}</p>
		{/if}
	</div>
{/if}

<style>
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

	td {
		height: var(--row-height);
		padding: var(--space-2) var(--space-3);
		font-size: var(--text-base);
		white-space: nowrap;
		overflow: hidden;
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
		width: 8rem;
	}

	.status-cell {
		width: 15rem;
	}

	.actions {
		width: 7.5rem;
		text-align: right;
	}

	tbody td {
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	tbody tr:hover td {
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

	.stack {
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}

	.app-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-ink);
		font-weight: var(--font-weight-medium);
	}

	/* A turned-off entry stays readable — it is still on the machine — but steps back. */
	.entry.off .app-name {
		color: var(--color-ink-muted);
	}

	/* The literal command line: a path and its arguments, so the data face. */
	.exec {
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

	.status {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}

	.qualifier {
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
		cursor: help;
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

	/* A narrow window keeps the name, the command, the status and the verb; the source goes. */
	@container startup (max-width: 44rem) {
		/* Not `display: none`: WebKit goes on counting a removed column in the table's least width,
		   and the list then runs past a window made smaller. */
		.source-cell {
			width: 1px;
			padding: 0;
			overflow: hidden;
			visibility: hidden;
		}

		.status-cell {
			width: 8rem;
		}

		.status {
			flex-direction: column;
			align-items: flex-start;
			gap: 2px;
		}

		.app-name {
			white-space: normal;
			overflow-wrap: anywhere;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		tbody td,
		.row-verbs .btn {
			transition: none;
		}
	}
</style>
