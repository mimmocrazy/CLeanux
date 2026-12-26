<script lang="ts">
	import { aptPreviewIssue, type UpdateChange } from './types';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import { keyed } from './keyed';

	/**
	 * The confirmation step before anything is upgraded, refreshed or updated.
	 *
	 * For the two apt paths this dialog is **apt's own simulation**, not a summary of the list
	 * the user was looking at. Every package `apt-get -s` said it would install is named,
	 * including the dependencies nobody selected — the ones that would otherwise appear only
	 * afterwards, in a sentence saying more was installed than was asked for.
	 *
	 * Three things it refuses to leave unsaid:
	 *
	 * 1. **Packages apt would remove.** The helper refuses such a transaction outright, and
	 *    the dialog says so before the prompt rather than after it.
	 * 2. **Selecting a phased package installs it ahead of Ubuntu's rollout.** Verified by
	 *    reconnaissance: `--only-upgrade` on a phased package installs it. Leaving that unsaid
	 *    would be the quiet kind of dishonesty.
	 * 3. **It cannot be interrupted.** One request, one response: once apt starts, it runs to
	 *    the end.
	 */
	interface Props {
		change: UpdateChange;
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { change, onCancel, onConfirm }: Props = $props();

	const TITLES: Record<UpdateChange['kind'], string> = {
		apt_all: 'Upgrade every ready package?',
		apt_selected: 'Upgrade the selected packages?',
		snaps: 'Refresh the selected snaps?',
		flatpak_user: 'Update your Flatpak apps?',
		flatpak_system: 'Update the system Flatpak apps?',
		dnf_all: 'Upgrade every available package?',
		dnf_selected: 'Upgrade the selected packages?',
		pacman_all: 'Upgrade every available package?'
	};

	/** The button says what the title asks: apt and dnf upgrade, snap refreshes, Flatpak updates. */
	const verb = $derived(TITLES[change.kind].split(' ')[0]);

	const isApt = $derived(change.kind === 'apt_all' || change.kind === 'apt_selected');
	const isDnf = $derived(change.kind === 'dnf_all' || change.kind === 'dnf_selected');
	const isPacman = $derived(change.kind === 'pacman_all');
	const simulation = $derived(change.simulation);
	const issue = $derived(aptPreviewIssue(change));
	const removals = $derived(simulation ? Math.max(simulation.to_remove, simulation.remove.length) : 0);

	/** `libc6:i386` is the 32-bit copy of `libc6`: one row in the list, so one choice. */
	const picked = (name: string) => change.names.includes(name.split(':')[0]);
	/** Packages apt would install that the user never picked. */
	const extras = $derived((simulation?.install ?? []).filter((name) => !picked(name)));
</script>

<ConfirmDialogShell title={TITLES[change.kind]} size="wide" {onCancel}>
	{#if issue === 'missing'}
		<p class="dialog-warning">
			apt could not be asked what this would do, so there is nothing to review. Nothing has
			been changed.
		</p>
	{:else if issue === 'unreadable'}
		<p class="dialog-warning">
			apt's answer could not be read, so this preview may be incomplete. Nothing has been
			changed. Run <code>apt-get -s upgrade</code> in a terminal to see it yourself.
		</p>
	{:else if issue === 'incomplete'}
		<p class="dialog-warning">The package list does not match apt’s totals. Refresh and try again.</p>
	{/if}

	{#if isApt && simulation?.parsed}
		{#if issue === 'removal'}
			<p class="dialog-warning">
				apt says this would <strong>remove</strong>
				{removals === 1 ? '1 package' : `${removals} packages`}{simulation.remove.length ? ` (${simulation.remove.join(', ')})` : ''}.
				CLeanux will not remove software behind an update
				button, so this will be refused. If you want it, run
				<code>sudo apt full-upgrade</code> in a terminal and read what it says.
			</p>
		{/if}

		{#if issue === 'empty'}
			<p class="dialog-note effect">
				apt would install nothing. Everything still listed is either being rolled out
				gradually or held back, so there is nothing here to do.
			</p>
		{:else if simulation.install.length > 0}
			<p class="dialog-note effect">
				apt would install {simulation.install.length === 1
					? '1 package'
					: `${simulation.install.length} packages`}. This is apt's own answer, not a
				summary:
			</p>
			<ul class="dialog-list">
				{#each keyed(simulation.install, (name) => name) as { key, item: name } (key)}
					<li>
						<span class="dialog-name">{name}</span>
						{#if !picked(name) && change.kind === 'apt_selected'}
							<span class="dialog-figure">pulled in as a dependency</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		{#if change.kind === 'apt_selected' && extras.length > 0}
			<p class="dialog-note">
				{extras.length === 1 ? '1 package was' : `${extras.length} packages were`} not
				selected by you: apt needs {extras.length === 1 ? 'it' : 'them'} for what you did
				select.
			</p>
		{/if}
	{:else if !isApt && change.names.length > 0}
		<p class="dialog-note effect">
			{change.names.length === 1 ? 'This will be updated' : 'These will be updated'}:
		</p>
		<ul class="dialog-list">
			{#each keyed(change.names, (name) => name) as { key, item: name } (key)}
				<li><span class="dialog-name">{name}</span></li>
			{/each}
		</ul>
	{:else if isDnf}
		<p class="dialog-note effect">
			dnf would upgrade every package it has a newer version for. Unlike apt, this is not
			previewed here: dnf's own dry-run guard runs inside the helper, immediately before it
			acts, and refuses the whole transaction if it would remove anything.
		</p>
	{:else if isPacman}
		<p class="dialog-note effect">
			pacman would upgrade every package it has a newer version for, using whatever sync
			database is already on disk. This is not previewed here: pacman's own preview guard
			runs inside the helper, immediately before it acts, and refuses the whole transaction
			outright if that preview fails for any reason.
		</p>
	{/if}

	{#if isDnf}
		<p class="dialog-note">
			dnf reports no currently-installed version and no security flag for these packages —
			this app does not invent either.
		</p>
	{:else if isPacman}
		<p class="dialog-note">
			If you refreshed pacman's database without upgrading soon after, this upgrade is what
			resolves that "partial upgrade" risk — Arch's own documentation recommends doing so.
		</p>
	{/if}

	{#if change.aheadOfRollout.length > 0}
		<p class="dialog-warning">
			{change.aheadOfRollout.join(', ')}
			{change.aheadOfRollout.length === 1 ? 'is' : 'are'} still being rolled out by Ubuntu.
			Installing {change.aheadOfRollout.length === 1 ? 'it' : 'them'} now puts this machine
			ahead of that rollout, which exists so problems are found on few systems rather than
			every one at once.
		</p>
	{/if}

	<p class="dialog-note">
		Your edited configuration files are never overwritten. Where a package ships a new
		version of one, it is written beside yours and you are told where.
	</p>

	<p class="dialog-note">
		This runs to completion once started and cannot be interrupted from here. It may take
		several minutes.
	</p>

	{#if change.needsAuthentication}
		<p class="dialog-note">This installs software as root, so you will be asked to authenticate.</p>
	{:else}
		<p class="dialog-note">This changes only your own installation, so nothing will ask you to authenticate.</p>
	{/if}

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>Cancel</button>
		<button type="button" class="btn btn-primary" disabled={issue !== null} onclick={onConfirm}>{verb}</button>
	{/snippet}
</ConfirmDialogShell>

<style>
	.effect {
		color: var(--color-ink);
	}
</style>
