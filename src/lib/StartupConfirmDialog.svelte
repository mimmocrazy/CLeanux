<script lang="ts">
	import type { StartupChange } from './types';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';

	/**
	 * The confirmation step before Phase 5 changes what starts.
	 *
	 * Nothing here is deleted, so the dialog's job is different from `CleanupConfirmDialog`'s:
	 * it has to correct the three things a person is most likely to assume wrongly.
	 *
	 * 1. **Disabling does not stop it.** A running service keeps running until the next
	 *    logout or reboot.
	 * 2. **A socket, path or timer can still start it.** `TriggeredBy` is not empty for a
	 *    surprising number of desktop services, and hiding that would make the switch a lie.
	 * 3. **Something else may require it.** `RequiredBy` names what would break.
	 *
	 * The exact mechanism is named too — which file is written, or which command it amounts
	 * to — so the user can check the work rather than take it on trust.
	 */
	interface Props {
		change: StartupChange;
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { change, onCancel, onConfirm }: Props = $props();

	const KINDS: Record<StartupChange['kind'], string> = {
		autostart: 'a login item',
		user_unit: 'a systemd user service',
		system_unit: 'a systemd system service'
	};

	const verb = $derived(change.enable ? 'Enable' : 'Disable');

	/** What the change amounts to on disk, in the terms the user could verify themselves. */
	const mechanism = $derived.by(() => {
		switch (change.kind) {
			case 'autostart':
				return change.enable
					? `Removes the CLeanux entry for ${change.id} from ~/.config/autostart, or sets Hidden=false in your own copy.`
					: `Writes Hidden=true into ~/.config/autostart/${change.id}. The distribution's own file in /etc/xdg/autostart is not touched.`;
			case 'user_unit':
				return `Runs systemctl --user ${change.enable ? 'enable' : 'disable'} ${change.id}. No authentication: this is your own session manager.`;
			case 'system_unit':
				return `Runs systemctl ${change.enable ? 'enable' : 'disable'} ${change.id} as root, through the CLeanux helper.`;
		}
	});

	const needsAuthentication = $derived(change.kind === 'system_unit');
</script>

<ConfirmDialogShell
	title="{verb} {change.label}?"
	summary="{KINDS[change.kind]} · {change.id}"
	{onCancel}
>
	<p class="dialog-note effect">
		{#if change.enable}
			It will start again from your next login. Nothing is started now.
		{:else}
			It will not start at your next login. Nothing is removed or uninstalled.
		{/if}
	</p>

	{#if !change.enable && change.active}
		<p class="dialog-warning">
			It is running right now, and disabling does not stop it. It keeps running until you
			log out or reboot.
		</p>
	{/if}

	{#if !change.enable && change.triggeredBy.length > 0}
		<p class="dialog-warning">
			{change.triggeredBy.join(', ')} can still start it on demand, so disabling it will not
			necessarily keep it from running.
		</p>
	{/if}

	{#if !change.enable && change.requiredBy.length > 0}
		<p class="dialog-warning">
			{change.requiredBy.join(', ')} {change.requiredBy.length === 1 ? 'requires' : 'require'}
			it, and may fail without it.
		</p>
	{/if}

	<p class="dialog-note">{mechanism}</p>

	{#if needsAuthentication}
		<p class="dialog-note">This changes a system service, so you will be asked to authenticate.</p>
	{/if}

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>Cancel</button>
		<button
			type="button"
			class="btn {change.enable ? 'btn-primary' : 'btn-destructive'}"
			onclick={onConfirm}
		>
			{verb}
		</button>
	{/snippet}
</ConfirmDialogShell>

<style>
	.effect {
		color: var(--color-ink);
	}
</style>
