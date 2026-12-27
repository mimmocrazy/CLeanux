<script lang="ts">
	import { t, decimals } from './i18n/index.svelte';
	import Badge from './Badge.svelte';
	import FoldGroup from './FoldGroup.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { filterUnits, isChangeable, stateLabel } from './startupItems';
	import type { Unit } from './types';
	import { gradual } from './gradual.svelte';
	import { keyed } from './keyed';

	/**
	 * One systemd scope's units, as ruled rows — the same component for the user manager and the
	 * system one, because the only real difference is who is allowed to change them.
	 *
	 * Two decisions worth stating:
	 *
	 * - **Units that cannot be changed are hidden by default, not omitted.** The switch that shows
	 *   them lives in the page header with the search (`filterUnits` explains why); when it is on,
	 *   each such unit says why it has no verb, on its state pill.
	 * - **The activation time is a measurement, not a verdict.** No "Impact: High" badge is
	 *   invented here; the page's footnote says exactly what the number is and what it is not.
	 *
	 * Phase 61C: one pill per row — systemd's own state — and the facts that qualify it (running,
	 * protected, started on demand, required) as quiet words carrying their reason on hover.
	 */
	interface Props {
		title: string;
		subtitle: string;
		units: Unit[];
		/** Set when the `systemctl list-unit-files` scan itself failed. Checked even when `units`
		 *  is empty, since a failed scan and a scope with no units both yield `[]`. */
		error?: string | null;
		/** True for the system scope: every change there goes through polkit. */
		needsAuthentication: boolean;
		/** The page header's search; matches the unit name and its description. */
		search?: string;
		/** The page header's "Show units that cannot be changed" switch. */
		showUnchangeable?: boolean;
		onRequestChange: (unit: Unit, enable: boolean) => void;
	}

	const {
		title,
		subtitle,
		units,
		error = null,
		needsAuthentication,
		search = '',
		showUnchangeable = false,
		onRequestChange
	}: Props = $props();

	const PROTECTED_REASON =
		t('CLeanux will not change this one from a list: the machine needs it to boot, log in or reach the network.');

	/** Why the state cannot be toggled — null once the unit is plain enabled/disabled. */
	function stateReason(unit: Unit): string | null {
		if (isChangeable(unit.state)) return null;
		switch (stateLabel(unit.state)) {
			case 'static':
				return t('Static: it has no [Install] section, so it cannot be enabled or disabled. Something else pulls it in.');
			case 'masked':
				return t('Masked: systemd already refuses to start it by any route.');
			case 'generated':
				return t('Generated at boot rather than backed by a file, so there is nothing to disable.');
			case 'alias':
				return t('An alias for another unit. Change that one instead.');
			case 'indirect':
				return t('Its enablement is decided by one of its alternatives.');
			default:
				return t('systemd reports its state as "{state}", which CLeanux does not know how to change safely.', { state: stateLabel(unit.state) });
		}
	}

	/** Why no verb is offered — always answered, never left as a missing button. */
	function unavailableReason(unit: Unit): string | null {
		return unit.protected ? PROTECTED_REASON : stateReason(unit);
	}

	/** "412 ms" / "1.2 s". A missing measurement renders as a dash, never as zero. */
	function formatActivation(ms: number | null): string {
		if (ms === null) return '—';
		return ms < 1000 ? `${ms} ms` : `${decimals(ms / 1000, 1)} s`;
	}

	const shown = $derived(filterUnits(units, search, showUnchangeable));
	const rows = gradual(() => shown.length);

	/** What the bars are drawn against: the slowest of the whole scope, so searching for one unit
	 *  does not make it look slow. */
	const slowest = $derived(Math.max(1, ...units.map((unit) => unit.activation_ms ?? 0)));
</script>

<div class="bleed">
	<FoldGroup id="units/{title}" {title} count={shown.length || undefined} captionStays held={search.trim() !== ''}>
		{#snippet caption()}
			{subtitle}
			{#if needsAuthentication}<span class="authentication">{t('Changing one of these asks you to authenticate.')}</span>{/if}
		{/snippet}
		{#if units.length === 0 && error}
			<StatusCallout tone="error" title={t('The unit scan failed')} message={error} />
		{:else if shown.length > 0}
			<table class="list">
				<thead>
					<tr>
						<th class="name-cell spec-label">{t('Name')}</th>
						<th class="status-cell spec-label">{t('Status')}</th>
						<th class="num spec-label" title={t('Measured by systemd-analyze blame at the last boot')}>{t('Boot time')}<sup>1</sup></th>
						<th class="actions"><span class="visually-hidden">{t('Actions')}</span></th>
					</tr>
				</thead>
				<tbody>
					{#each keyed(shown.slice(0, rows.room), (unit) => unit.id) as { key, item: unit } (key)}
						{@const reason = unavailableReason(unit)}
						<tr>
							<td class="name-cell">
								<span class="stack">
									<span class="unit-name">{unit.description || unit.id}</span>
									{#if unit.description}<span class="id" title={unit.id}>{unit.id}</span>{/if}
								</span>
							</td>
							<td class="status-cell">
								<span class="status">
									<Badge label={stateLabel(unit.state)} title={stateReason(unit) ?? undefined} />
									{#if unit.active}
										<span class="qualifier running">{t('running')}</span>
									{/if}
									{#if unit.protected}
										<span class="qualifier" title={PROTECTED_REASON}>{t('system protected')}</span>
									{/if}
									{#if unit.triggered_by.length > 0}
										<span
											class="qualifier"
											title={t('Started on demand by {names} — disabling it will not necessarily keep it from running.', { names: unit.triggered_by.join(', ') })}
											>{t('on demand')}</span
										>
									{/if}
									{#if unit.required_by.length > 0}
										<span class="qualifier" title={t('Required by {names}.', { names: unit.required_by.join(', ') })}>{t('required')}</span>
									{/if}
								</span>
							</td>
							<td class="num">
								{#if unit.activation_ms !== null}
									<span class="took" aria-hidden="true">
										<span style:inline-size="{(unit.activation_ms / slowest) * 100}%"></span>
									</span>
								{/if}
								<span class="figure" class:unknown={unit.activation_ms === null}>{formatActivation(unit.activation_ms)}</span>
							</td>
							<!--
								A button, not a switch, for the reason `Switch.svelte` states: this opens a
								confirmation dialog, and only a control that takes effect the moment it moves is
								allowed to be a switch.
							-->
							<td class="actions">
								{#if !reason}
									<span class="row-verbs">
										<button
											type="button"
											class="btn btn-sm btn-ghost"
											aria-label="{unit.state === 'enabled' ? t('Disable') : t('Enable')} {unit.id}…"
											onclick={() => onRequestChange(unit, unit.state !== 'enabled')}
										>
											{unit.state === 'enabled' ? t('Disable…') : t('Enable…')}
										</button>
									</span>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{:else}
			<p class="empty">{t('Nothing matches.')}</p>
		{/if}
	</FoldGroup>
</div>

<style>
	.authentication {
		margin-left: var(--space-1);
		color: var(--color-ink);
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
		top: calc(var(--row-height) - var(--scroll-inset-top, 0px));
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

	.status-cell {
		width: 19rem;
	}

	.num {
		width: 12rem;
		text-align: right;
	}

	td.num {
		position: relative;
	}

	/* To scale, all from one line: the slow ones are found without reading a figure. */
	.took {
		position: absolute;
		inset: 50% 5.5rem auto var(--space-3);
		height: 6px;
		translate: 0 -50%;
	}

	.took span {
		display: block;
		height: 100%;
		min-width: 3px;
		border-radius: var(--radius-pill);
		background: var(--viz-ochre);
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

	.stack {
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}

	.unit-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-ink);
		font-weight: var(--font-weight-medium);
	}

	/* The unit file's name: what systemctl and the confirmation act on. */
	.id {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
	}

	.status {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}

	.qualifier {
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}

	.qualifier[title] {
		cursor: help;
	}

	/* Running or not is the fact looked for first, so it alone carries the live colour. */
	.qualifier.running {
		color: var(--color-safe-text);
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
		padding-inline: var(--bleed);
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	/* A narrow window keeps the name, the state pill, the time and the verb. */
	@container startup (max-width: 48rem) {
		.status-cell {
			width: 11rem;
		}

		.qualifier:not(.running) {
			display: none;
		}

		.unit-name {
			white-space: normal;
			overflow-wrap: anywhere;
		}
	}

	/* Narrower, the state goes under the pill and the bar gives its room to the name, which wraps. */
	@container startup (max-width: 40rem) {
		.status-cell {
			width: 6.5rem;
		}

		.status {
			flex-direction: column;
			align-items: flex-start;
			gap: 2px;
		}

		.took {
			display: none;
		}

		.num {
			width: 6rem;
		}

		.actions {
			width: 6.5rem;
			padding-left: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		tbody td,
		.row-verbs .btn {
			transition: none;
		}
	}
</style>
