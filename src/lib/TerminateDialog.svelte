<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { plural } from './sentence';
	import { untrack } from 'svelte';
	import type { AppGroup, GroupedProcess } from './types';
	import Badge from './Badge.svelte';
	import Checkbox from './Checkbox.svelte';
	import { formatMemory } from './format';
	import { keyed } from './keyed';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';

	/**
	 * The confirmation step for the one destructive action in this phase.
	 *
	 * The guiding principle is not satisfied by a yes/no prompt: the user has to be able to
	 * see exactly which processes will be signalled before agreeing, which is why every one
	 * of them is listed rather than summarised as a count.
	 */
	interface Props {
		group: AppGroup;
		/** The subset to terminate. The whole group, or a single process from it. */
		targets: GroupedProcess[];
		currentUid: number;
		onCancel: () => void;
		onConfirm: (force: boolean) => void;
		/**
		 * Phase 61C — "Force quit…" in a row's overflow menu opens this same dialog with the box
		 * already ticked. It is still a box: the user sees it, and can untick it, before anything
		 * is signalled.
		 */
		initialForce?: boolean;
	}

	const { group, targets, currentUid, onCancel, onConfirm, initialForce = false }: Props = $props();

	const needsAuthentication = $derived(targets.some((p) => p.uid !== currentUid));
	const totalMemory = $derived(targets.reduce((sum, p) => sum + p.memory_kilobytes, 0));

	let force = $state(untrack(() => initialForce));

	/** The title says what the button does: ticking Force changes both. */
	const verb = $derived(force ? t('Force quit') : t('Quit'));
	const title = $derived(
		targets.length > 1
			? force
				? t('Force quit {name}?', { name: group.name })
				: t('Quit {name}?', { name: group.name })
			: force
				? t('Force quit this process?')
				: t('Quit this process?')
	);
	const summary = $derived.by(() => {
		const memory = formatMemory(totalMemory);
		const said = group.memory_exact ? memory : t('{size} (approximate)', { size: memory });
		return `${plural(targets.length, 'process', 'processes')} · ${said}`;
	});
</script>

<ConfirmDialogShell {title} {summary} {onCancel}>
	<p class="dialog-warning">
		{t('Unsaved work in {name} will be lost. This cannot be undone.', { name: group.name })}
	</p>

	<ul class="dialog-list">
		{#each keyed(targets, (process) => process.pid) as { key, item: process } (key)}
			<li>
				<span class="pid dialog-mono">{process.pid}</span>
				<span class="dialog-name">{process.label}</span>
				<!--
					Amber, not neutral. These are the exact rows that will raise an authentication
					prompt and that belong to somebody else's session — the definition of something
					to look at twice before confirming.
				-->
				{#if process.uid !== currentUid}
					<Badge
						variant="check-first"
						label={t('another user')}
						title={t('Owned by a different user account, so quitting it needs authentication')}
					/>
				{/if}
				<span class="dialog-figure">{formatMemory(process.memory_kilobytes)}</span>
			</li>
		{/each}
	</ul>

	{#if needsAuthentication}
		<p class="dialog-note">
			{t('Some of these belong to another user, so you will be asked to authenticate.')}
		</p>
	{/if}

	<label class="dialog-option">
		<Checkbox bind:checked={force} />
		{t('Force immediately, without asking the application to close first')}
	</label>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		<button type="button" class="btn btn-destructive" onclick={() => onConfirm(force)}>
			{verb}
		</button>
	{/snippet}
</ConfirmDialogShell>

<style>
	.pid {
		min-width: 4.5rem;
		color: var(--color-ink-muted);
	}
</style>
