<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { plural } from './sentence';
	import { aptPreviewIssue, type UpdateChange } from './types';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import { formatBytes } from './format';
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
		apt_all: t('Upgrade every ready package?'),
		apt_selected: t('Upgrade the selected packages?'),
		snaps: t('Refresh the selected snaps?'),
		flatpak_user: t('Update your Flatpak apps?'),
		flatpak_system: t('Update the system Flatpak apps?'),
		dnf_all: t('Upgrade every available package?'),
		dnf_selected: t('Upgrade the selected packages?'),
		pacman_all: t('Upgrade every available package?'),
		system_image: t('Download the new version of the system?'),
		brew: t('Upgrade the selected packages?')
	};

	const isImage = $derived(change.kind === 'system_image');

	/** The button says what the title asks: apt and dnf upgrade, snap refreshes, Flatpak updates. */
	const verb = $derived(isImage ? t('Download') : change.kind === 'snaps' ? t('Refresh') : change.kind.startsWith('flatpak') ? t('Update') : t('Upgrade'));

	const isApt = $derived(change.kind === 'apt_all' || change.kind === 'apt_selected');
	const isDnf = $derived(change.kind === 'dnf_all' || change.kind === 'dnf_selected');
	const isPacman = $derived(change.kind === 'pacman_all');
	const plans = $derived(change.plans ?? []);
	const brewChanges = $derived(plans.flatMap((plan) => plan.changes));
	const fromSource = $derived(plans.flatMap((plan) => plan.from_source));
	/** A package from a tap is picked as `user/tap/name`, and brew may answer with the name alone. */
	const own = (name: string) => name.slice(name.lastIndexOf('/') + 1);
	const asked = $derived(new Set(change.names.map(own)));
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
			{t('apt could not be asked what this would do, so there is nothing to review. Nothing has been changed.')}
		</p>
	{:else if issue === 'unreadable'}
		<p class="dialog-warning">
			{t("apt's answer could not be read, so this preview may be incomplete. Nothing has been changed. Run")} <code>apt-get -s upgrade</code> {t('in a terminal to see it yourself.')}
		</p>
	{:else if issue === 'incomplete'}
		<p class="dialog-warning">{t('The package list does not match apt’s totals. Refresh and try again.')}</p>
	{/if}

	{#if isApt && simulation?.parsed}
		{#if issue === 'removal'}
			<p class="dialog-warning">
				{t('apt says this would')} <strong>{t('remove')}</strong>
				{plural(removals, 'package', 'packages')}{simulation.remove.length ? ` (${simulation.remove.join(', ')})` : ''}.
				{t('CLeanux will not remove software behind an update button, so this will be refused. If you want it, run')}
				<code>sudo apt full-upgrade</code> {t('in a terminal and read what it says.')}
			</p>
		{/if}

		{#if issue === 'empty'}
			<p class="dialog-note effect">
				{t('apt would install nothing. Everything still listed is either being rolled out gradually or held back, so there is nothing here to do.')}
			</p>
		{:else if simulation.install.length > 0}
			<p class="dialog-note effect">
				{t("apt would install {packages}. This is apt's own answer, not a summary:", {
					packages: plural(simulation.install.length, 'package', 'packages')
				})}
			</p>
			<ul class="dialog-list">
				{#each keyed(simulation.install, (name) => name) as { key, item: name } (key)}
					<li>
						<span class="dialog-name">{name}</span>
						{#if !picked(name) && change.kind === 'apt_selected'}
							<span class="dialog-figure">{t('pulled in as a dependency')}</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		{#if change.kind === 'apt_selected' && extras.length > 0}
			<p class="dialog-note">
				{tn(
					extras.length,
					'{n} package was not selected by you: apt needs it for what you did select.',
					'{n} packages were not selected by you: apt needs them for what you did select.'
				)}
			</p>
		{/if}
	{:else if change.kind === 'brew'}
		<p class="dialog-note effect">
			{t('Homebrew would change {packages}. This is its own answer:', { packages: plural(brewChanges.length, 'package', 'packages') })}
		</p>
		<ul class="dialog-list">
			{#each keyed(brewChanges, (entry) => entry.name) as { key, item: entry } (key)}
				<li>
					<span class="dialog-name">
						{entry.name}
						{#if !asked.has(own(entry.name))}<span class="along">{entry.from === null ? t('new, needed by the others') : t('goes along with the others')}</span>{/if}
					</span>
					<span class="dialog-figure">
						{entry.from === null ? entry.to : `${entry.from} → ${entry.to}`}{entry.download_bytes === null ? '' : ` · ${formatBytes(entry.download_bytes)}`}
					</span>
				</li>
			{/each}
		</ul>
		{#if fromSource.length > 0}
			<p class="dialog-warning">
				{t('There is no ready-made version of {names} for this machine. Homebrew would build it here, which can take hours.', { names: fromSource.join(', ') })}
			</p>
		{/if}
		{#if plans.some((plan) => plan.kind === 'cask')}
			<p class="dialog-note">
				{t('Close the applications in this list first. One that needs your password to install stops here with an error: upgrade that one in a terminal.')}
			</p>
		{/if}
	{:else if !isApt && change.names.length > 0}
		<p class="dialog-note effect">
			{change.names.length === 1 ? t('This will be updated:') : t('These will be updated:')}
		</p>
		<ul class="dialog-list">
			{#each keyed(change.names, (name) => name) as { key, item: name } (key)}
				<li><span class="dialog-name">{name}</span></li>
			{/each}
		</ul>
	{:else if isDnf}
		<p class="dialog-note effect">
			{t("dnf would upgrade every package it has a newer version for. Unlike apt, this is not previewed here: dnf's own dry-run guard runs inside the helper, immediately before it acts, and refuses the whole transaction if it would remove anything.")}
		</p>
	{:else if isImage}
		<p class="dialog-note effect">
			{t('If there is a newer version, it is downloaded and made ready beside the one in use, which is not touched.')}
		</p>
		<p class="dialog-note">
			{t('It starts when you restart, and nothing will be restarted for you. The version in use now stays in the start-up menu, so you can go back to it.')}
		</p>
	{:else if isPacman}
		<p class="dialog-note effect">
			{t("pacman would upgrade every package it has a newer version for, using whatever sync database is already on disk. This is not previewed here: pacman's own preview guard runs inside the helper, immediately before it acts, and refuses the whole transaction outright if that preview fails for any reason.")}
		</p>
	{/if}

	{#if isDnf}
		<p class="dialog-note">
			{t('dnf reports no currently-installed version and no security flag for these packages — this app does not invent either.')}
		</p>
	{:else if isPacman}
		<p class="dialog-note">
			{t('If you refreshed pacman\'s database without upgrading soon after, this upgrade is what resolves that "partial upgrade" risk — Arch\'s own documentation recommends doing so.')}
		</p>
	{/if}

	{#if change.aheadOfRollout.length > 0}
		<p class="dialog-warning">
			{change.aheadOfRollout.length === 1
				? t('{names} is still being rolled out by Ubuntu. Installing it now puts this machine ahead of that rollout, which exists so problems are found on few systems rather than every one at once.', { names: change.aheadOfRollout[0] })
				: t('{names} are still being rolled out by Ubuntu. Installing them now puts this machine ahead of that rollout, which exists so problems are found on few systems rather than every one at once.', { names: change.aheadOfRollout.join(', ') })}
		</p>
	{/if}

	{#if !isImage && change.kind !== 'brew'}
	<p class="dialog-note">
		{t('Your edited configuration files are never overwritten. Where a package ships a new version of one, it is written beside yours and you are told where.')}
	</p>
	{/if}

	<p class="dialog-note">
		{t('This runs to completion once started and cannot be interrupted from here. It may take several minutes.')}
	</p>

	{#if isImage}
		<p class="dialog-note">{t('The system may ask you to authenticate.')}</p>
	{:else if change.needsAuthentication}
		<p class="dialog-note">{t('This installs software as root, so you will be asked to authenticate.')}</p>
	{:else if change.kind === 'brew'}
		<p class="dialog-note">{t('Homebrew’s folder is yours, so you will not be asked to authenticate.')}</p>
	{:else}
		<p class="dialog-note">{t('This changes only your own installation, so nothing will ask you to authenticate.')}</p>
	{/if}

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		<button type="button" class="btn btn-primary" disabled={issue !== null} onclick={onConfirm}>{verb}</button>
	{/snippet}
</ConfirmDialogShell>

<style>
	.effect {
		color: var(--color-ink);
	}

	.along {
		color: var(--color-ink-muted);
		font-size: var(--text-xs);
	}
</style>
