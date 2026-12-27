<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { plural } from './sentence';
	import type { StackAction, StackMembers } from './types';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import { keyed } from './keyed';

	/**
	 * The confirmation for a stack-wide start, stop or restart.
	 *
	 * One button here acts on several containers, so a yes/no prompt would not satisfy this
	 * project's rule: the containers are listed **by name**, resolved from the daemon a moment
	 * ago, rather than summarised as "the whole stack" and left to the user's memory of what is
	 * in it. Compose stacks outlive the memory of who added what to them.
	 *
	 * The count of what would actually change is separate from the count of what is in the stack.
	 * "Stop 5 containers" over a stack where two are already stopped overstates what the button
	 * does, and a person deciding whether to press it is deciding on that number.
	 */
	interface Props {
		members: StackMembers;
		action: StackAction;
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { members, action, onCancel, onConfirm }: Props = $props();

	const label = $derived(members.project ?? t('the containers outside a stack'));
	const verb = $derived(action === 'start' ? t('Start') : action === 'stop' ? t('Stop') : t('Restart'));
	const title = $derived(
		action === 'start' ? t('Start {name}?', { name: label }) : action === 'stop' ? t('Stop {name}?', { name: label }) : t('Restart {name}?', { name: label })
	);
	const unchanged = $derived(members.names.length - members.affected);

	const touched = $derived.by(() => {
		const figures = { n: members.affected, all: plural(members.names.length, 'container', 'containers') };
		if (action === 'start') return t('{n} of {all} will be started.', figures);
		return action === 'stop' ? t('{n} of {all} will be stopped.', figures) : t('{n} of {all} will be restarted.', figures);
	});
</script>

<ConfirmDialogShell {title} testId="stack-action-dialog" {onCancel}>
	<p class="dialog-note" data-testid="stack-action-summary">
		<span class="affected">{touched}</span>
		{#if unchanged > 0 && action !== 'restart'}
			{action === 'start'
				? tn(
						unchanged,
						'The other one is already running and will not be touched.',
						'The other {n} are already running and will not be touched.'
					)
				: tn(
						unchanged,
						'The other one is already stopped and will not be touched.',
						'The other {n} are already stopped and will not be touched.'
					)}
		{/if}
	</p>

	{#if action === 'stop' || action === 'restart'}
		<p class="dialog-warning">
			{action === 'stop'
				? t("Anything these containers are in the middle of will be interrupted. Data in a volume survives; data written only inside a container's own writable layer survives a stop too, but unsaved work inside a running process does not.")
				: t("Anything these containers are in the middle of will be interrupted. Data in a volume survives; data written only inside a container's own writable layer survives a restart too, but unsaved work inside a running process does not.")}
		</p>
	{/if}

	<ul class="dialog-list">
		{#each keyed(members.names, (name) => name) as { key, item: name } (key)}
			<li><span class="dialog-name">{name}</span></li>
		{/each}
	</ul>

	<p class="dialog-note">
		{t('There is no stack operation in the Docker API — a stack is a Compose label, not something the daemon acts on. Each container above is a separate request, and if one fails the rest still run; you will be told exactly which one did not.')}
	</p>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		<button
			type="button"
			class="btn {action === 'start' ? 'btn-primary' : 'btn-destructive'}"
			disabled={members.affected === 0}
			onclick={onConfirm}
		>
			{members.affected === 0 ? t('Nothing to do') : `${verb} ${members.affected}`}
		</button>
	{/snippet}
</ConfirmDialogShell>

<style>
	/* What the button will do reads in ink; the rest of the sentence is context. */
	.affected {
		color: var(--color-ink);
	}
</style>
