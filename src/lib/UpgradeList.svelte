<script lang="ts" module>
	import type { Snippet } from 'svelte';

	export interface UpgradeLine {
		id: string;
		name: string;
		/** The installed version, where the package manager reports one. */
		from?: string;
		to: string;
		/** Whether this one fixes a security problem, by the source it comes from. */
		security?: boolean;
		/** Where it comes from, how big it is, how far it has been rolled out: the last column. */
		note?: string;
		/** How much of the world has it already, when that is a known figure. */
		percent?: number | null;
	}

	export interface UpgradeGroup {
		key: string;
		title: string;
		lines: UpgradeLine[];
		/** What sets this group apart, in a sentence or two. */
		caption?: string | Snippet;
		/** The one thing to do with the whole group, on the line of its heading. */
		action?: Snippet;
	}
</script>

<script lang="ts">
	import { t } from './i18n/index.svelte';
	import Checkbox from './Checkbox.svelte';
	import FoldGroup from './FoldGroup.svelte';
	import { splitVersion } from './versions';
	import { keyed } from './keyed';

	/**
	 * What a package manager would update: the same list for apt, dnf, pacman, snap and Flatpak.
	 *
	 * One set of columns runs down the whole page (name, installed version, new version, source)
	 * and each group is a heading over its own rows, with the verb that acts on it at the end of
	 * that heading. So there is one way to read it, whichever package manager is on screen.
	 *
	 * `selected` is absent where a manager has no "only these" operation (pacman, Flatpak): no
	 * tick boxes are drawn that would lead nowhere.
	 */
	interface Props {
		/** Which manager's page this is, so folding one page's list leaves the others alone. */
		scope: string;
		groups: UpgradeGroup[];
		/** What the rows are, over the first column. */
		nameLabel?: string;
		/** What the last column holds; without it there is no last column. */
		noteLabel?: string;
		/** Whether the manager says which version is installed now. */
		installed?: boolean;
		selected?: ReadonlySet<string>;
		onToggle?: (id: string) => void;
		onToggleGroup?: (key: string) => void;
	}

	const { scope, groups, nameLabel = t('Package'), noteLabel, installed = false, selected, onToggle, onToggleGroup }: Props = $props();

	const isPicked = (line: UpgradeLine) => selected?.has(line.id) ?? false;
</script>

{#snippet identity(line: UpgradeLine)}
	<span class="name">{line.name}</span>
{/snippet}

{#snippet row(line: UpgradeLine)}
	{@const version = splitVersion(line.from, line.to)}
	<li class="row" class:selected={isPicked(line)}>
		{#if selected}
			<label class="pick" title={line.name}>
				<Checkbox checked={isPicked(line)} onCheckedChange={() => onToggle?.(line.id)} />
				{@render identity(line)}
			</label>
		{:else}
			<span class="pick" title={line.name}>{@render identity(line)}</span>
		{/if}
		{#if installed}
			<span class="from" data-before={t('from')}>{line.from}</span>
		{/if}
		<!-- The part that changes is the part in ink: two versions differ by one number at the end. -->
		<span class="to">{#if version.same}<span class="same">{version.same}</span>{/if}{version.changed}</span>
		{#if noteLabel}
			<span class="note">
				{#if line.percent !== null && line.percent !== undefined}
					<!-- How many machines have it already: the words beside it say the same. -->
					<span class="rollout" aria-hidden="true"><span style:inline-size="{line.percent}%"></span></span>
				{/if}
				{#if line.security}<span class="security">{t('Security')}</span>{/if}
				{#if line.note}<span class="origin" class:beside={line.security}>{line.note}</span>{/if}
			</span>
		{/if}
	</li>
{/snippet}

<div
	class="upgrade-list bleed"
	class:selectable={selected}
	class:with-installed={installed}
	class:with-note={noteLabel}
>
	<div class="headers" aria-hidden="true">
		<span class="first">{nameLabel}</span>
		{#if installed}<span class="from">{t('Installed|one')}</span>{/if}
		<span>{t('New version')}</span>
		{#if noteLabel}<span>{noteLabel}</span>{/if}
	</div>

	{#each groups as group (group.key)}
		{@const all = group.lines.length > 0 && group.lines.every(isPicked)}
		{@const ticked = group.lines.filter(isPicked).length}
		<div class="group">
			{#if group.lines.length > 0}
				<FoldGroup
					id="updates/{scope}/{group.key}"
					title={group.title}
					count={group.lines.length}
					caption={group.caption}
					action={group.action}
					pick={selected && {
						checked: all,
						some: ticked > 0,
						ticked,
						label: all ? t('Deselect all') : t('Select all'),
						onChange: () => onToggleGroup?.(group.key)
					}}
				>
					<ul>
						{#each keyed(group.lines, (line) => line.id) as { key, item: line } (key)}
							{@render row(line)}
						{/each}
					</ul>
				</FoldGroup>
			{:else}
				<FoldGroup id="updates/{scope}/{group.key}" title={group.title} caption={group.caption} action={group.action} />
			{/if}
		</div>
	{/each}
</div>

<style>
	.upgrade-list {
		--columns: minmax(0, 1.5fr) minmax(0, 1fr);
		--indent: 1.25rem;
		--fold-top: var(--row-height-compact);
		container: upgrades / inline-size;
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.with-note {
		--columns: minmax(0, 1.5fr) minmax(0, 1fr) 15rem;
	}

	.with-installed {
		--columns: minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1fr);
	}

	.with-installed.with-note {
		--columns: minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1fr) 15rem;
	}

	/* A tick box and its gap. */
	.selectable {
		--indent: calc(1.25rem + var(--space-3));
	}

	.headers,
	.row {
		display: grid;
		grid-template-columns: var(--columns);
		align-items: center;
		column-gap: var(--space-5);
		padding-inline: var(--bleed);
	}

	.headers {
		position: sticky;
		top: calc(-1 * var(--scroll-inset-top, 0px));
		z-index: var(--z-sticky);
		height: var(--row-height-compact);
		background: var(--color-canvas);
		color: var(--color-ink-faint);
		font-size: var(--text-xs);
		font-weight: var(--font-weight-medium);
		letter-spacing: var(--tracking-xs);
	}

	/* The columns are the rows', which stand a step in from their heading. */
	.headers {
		padding-left: calc(var(--bleed) + var(--indent));
	}

	.selectable .first {
		padding-left: var(--indent);
	}

	.group + .group {
		margin-top: var(--space-6);
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row {
		min-height: var(--row-height);
		border-radius: var(--radius-md);
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	.row:hover,
	.row.selected {
		background-color: var(--color-row-wash);
	}

	.pick {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
	}

	label.pick {
		cursor: pointer;
	}

	.row > .pick {
		align-self: stretch;
	}

	.name {
		font-weight: var(--font-weight-medium);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Versions are compared character by character, so the data face. */
	.row > .from,
	.to {
		font-family: var(--font-data);
		font-size: var(--text-xs);
		user-select: text;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row > .from,
	.same {
		color: var(--color-ink-faint);
	}

	.note {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.security {
		font-weight: var(--font-weight-medium);
	}

	.origin {
		color: var(--color-ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.rollout {
		width: 5rem;
		height: 6px;
		flex: none;
		overflow: hidden;
		border-radius: var(--radius-pill);
		background: color-mix(in srgb, var(--color-ink) 8%, transparent);
	}

	.rollout span {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: var(--viz-apps);
	}

	@media (prefers-reduced-motion: reduce) {
		.row {
			transition: none;
		}
	}

	/* Not enough room for two versions side by side: the installed one goes under the new one. */
	@container upgrades (max-width: 52rem) {
		.with-note .headers,
		.with-note .row,
		.with-installed.with-note .headers,
		.with-installed.with-note .row {
			grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) 9.5rem;
		}

		.name {
			white-space: normal;
			overflow-wrap: anywhere;
		}

		.with-installed .headers > .from {
			display: none;
		}

		.with-installed .row {
			min-height: var(--row-height-tall);
			align-content: center;
		}

		.with-installed .row > .pick,
		.with-installed .row > .note {
			grid-row: 1 / 3;
		}

		.with-installed .row > .to {
			grid-column: 2;
			grid-row: 1;
			align-self: end;
		}

		.with-installed .row > .from {
			grid-column: 2;
			grid-row: 2;
			align-self: start;
		}

		.with-installed .row > .from:not(:empty)::before {
			content: attr(data-before) ' ';
			font-family: var(--font-body);
		}

		.with-installed .row > .note {
			grid-column: 3;
		}

		/* The column holds one word here, and "Security" is the one that matters. */
		.rollout,
		.origin.beside {
			display: none;
		}
	}

	/* Narrower, the versions are a line under the name, which has the row to itself. */
	@container upgrades (max-width: 40rem) {
		.upgrade-list .headers,
		.upgrade-list .row {
			grid-template-columns: fit-content(60%) minmax(0, 1fr) minmax(0, max-content);
			column-gap: var(--space-2);
		}

		.with-installed.with-note .headers,
		.with-installed.with-note .row {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 7.5rem;
		}

		.upgrade-list .headers > .first {
			grid-column: 1 / 3;
		}

		.upgrade-list .headers > :not(.first):not(:last-child),
		.upgrade-list:not(.with-note) .headers > :not(.first) {
			display: none;
		}

		.upgrade-list .row {
			min-height: var(--row-height-tall);
			align-content: center;
			align-items: start;
			padding-block: var(--space-2);
		}

		.upgrade-list .row > .pick {
			grid-area: 1 / 1 / 2 / 3;
		}

		.upgrade-list .row > .to {
			align-self: start;
			grid-area: 2 / 1;
		}

		.upgrade-list .row > .from {
			grid-area: 2 / 2;
		}

		.upgrade-list.selectable .row > .to {
			padding-left: var(--indent);
		}

		.upgrade-list .row > .note {
			align-self: center;
			grid-area: 1 / 3 / 3 / 4;
		}

		.upgrade-list:not(.with-installed) .row > .to {
			grid-column: 1 / 3;
		}

		.upgrade-list .row > .to,
		.upgrade-list .row > .from {
			white-space: normal;
			overflow-wrap: anywhere;
		}
	}
</style>
