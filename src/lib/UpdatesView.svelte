<script module lang="ts">
	/**
	 * An update in progress, kept outside the component: leaving the tab unmounts it, and coming
	 * back must not offer to start again what is still running.
	 */
	const work = $state({ running: false });
</script>

<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import { invoke } from '@tauri-apps/api/core';
	import { onMount } from 'svelte';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import AptUpdatesCard from './AptUpdatesCard.svelte';
	import BrewUpdatesCard from './BrewUpdatesCard.svelte';
	import DnfUpdatesCard from './DnfUpdatesCard.svelte';
	import EmptyState from './EmptyState.svelte';
	import FlatpakUpdatesCard from './FlatpakUpdatesCard.svelte';
	import MachineFacts, { type MachineFact } from './MachineFacts.svelte';
	import PacmanUpdatesCard from './PacmanUpdatesCard.svelte';
	import ProgressBar from './ProgressBar.svelte';
	import Skeleton from './Skeleton.svelte';
	import SnapUpdatesCard from './SnapUpdatesCard.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import SystemImageCard from './SystemImageCard.svelte';
	import UpdateConfirmDialog from './UpdateConfirmDialog.svelte';
	import { aptPreviewIssue, isPhased } from './types';
	import { ensureScanned, refreshFilesystems, updatesAvailability, updatesScan } from './stores/scans.svelte';
	import { toasts } from './toasts.svelte';
	import type { UpdatesSubTab } from './sections';
	import type { BrewKind, Simulation, UpdateChange, UpdateReport, UpgradePlan } from './types';

	/**
	 * The "Updates" tab: three package managers in one place, each still told apart.
	 *
	 * **Phase 23A scans on mount, once per session.** This is the slowest tab in the app —
	 * `apt list --upgradable`, `apt-get -s`, `apt-cache policy`, `snap refresh --list` and
	 * `flatpak remote-ls --updates`, several of them over the network — which used to be the
	 * reason it waited for a click. But it is also unprivileged and read-only, and a tab that
	 * opens knowing nothing about the machine it is showing is worse than one that took a few
	 * seconds to fill in. `ensureScanned` shares the flight with Home's own auto-scan of the
	 * same command, so arriving here after Home has already asked costs nothing further.
	 * Returning to the tab still shows what was found rather than asking again.
	 *
	 * The scan is entirely unprivileged, so looking never raises a prompt. Only installing
	 * does.
	 *
	 * The confirmation for apt is fetched separately, from `preview_upgrade`: it is apt's own
	 * simulation of the exact operation about to be requested, so what the user approves is
	 * what apt said would happen rather than what this app inferred. The helper then runs the
	 * same simulation again for itself before executing — it does not take this one on trust.
	 *
	 * **Phase 24I: `activeTab`** picks which of the three package-manager cards is on screen;
	 * `App.svelte` owns the state and renders the pill control (`InnerTabs`) in the fixed
	 * header, the same "one shared scan, one mounted component, prop-driven sub-tab" shape
	 * Applications' Running/Startup split already uses. Unlike Cleaner's three pills, which
	 * swap entirely separate top-level components with their own data-fetch lifecycles, all
	 * three sections here read off the one combined `report` already scanned above — nothing
	 * about the fetch changes, only which card renders.
	 */
	interface Props {
		activeTab?: UpdatesSubTab;
	}
	// Defaults to 'apt', matching App.svelte's own initial `updatesTab` state — this component
	// predates the prop and is still exercised directly (without a wrapping App.svelte) by
	// several test suites, so an unset tab should behave the same as it always has rather than
	// rendering none of the three cards.
	const { activeTab = 'apt' }: Props = $props();

	const available = $derived(updatesAvailability.available);
	const report = $derived(updatesScan.result);
	const loading = $derived(updatesScan.pending);
	const busy = $derived(work.running);
	let previewing = $state(false);
	let pending = $state<UpdateChange | null>(null);

	onMount(async () => {
		if (!updatesAvailability.probed) {
			try {
				updatesAvailability.record(await invoke<boolean>('updates_available'));
			} catch (cause) {
				toasts.error(tb(cause));
			}
		}
		if (updatesAvailability.available) {
			void ensureScanned(updatesScan, 'scan_updates');
		}
	});

	async function scan() {
		const token = updatesScan.begin();
		updatesScan.pending = true;
		updatesScan.error = null;
		try {
			updatesScan.set(await invoke<UpdateReport>('scan_updates'), token);
		} catch (cause) {
			if (!updatesScan.current(token)) return;
			if (report === null) updatesScan.error = tb(cause);
			else toasts.error(tb(cause));
		} finally {
			if (updatesScan.current(token)) updatesScan.pending = false;
		}
	}

	/**
	 * Phase 61D: the header's Refresh. Re-reads what apt, snapd and flatpak already know —
	 * unprivileged, like the scan on mount. Refreshing apt's index is the card's own
	 * "Refresh index…", which downloads and asks to authenticate.
	 */
	export function rescan() {
		if (busy || loading || previewing || pending) return;
		return scan();
	}

	/** How old the index is, in the words a person would use. */
	function indexAge(seconds: number | null): string {
		if (seconds === null) return t('never refreshed, or apt has not recorded it');
		if (seconds < 3600) return t('refreshed within the last hour');
		const hours = Math.floor(seconds / 3600);
		if (hours < 48) return tn(hours, 'refreshed {n} hour ago', 'refreshed {n} hours ago');
		return t('refreshed {n} days ago', { n: Math.floor(hours / 24) });
	}

	/** Asks apt what it would do, then opens the dialog with that answer. */
	async function requestApt(kind: 'apt_all' | 'apt_selected', names: string[]) {
		if (busy || loading || previewing || pending) return;
		const original = report;
		previewing = true;
		let simulation: Simulation | null = null;
		try {
			simulation = await invoke<Simulation>('preview_upgrade', { names });
		} catch (cause) {
			// The dialog still opens, saying the preview could not be obtained. Silently
			// proceeding without one would be installing software with no review at all.
			toasts.error(tb(cause));
		} finally {
			previewing = false;
		}
		if (activeTab !== 'apt' || updatesScan.result !== original || pending) return;

		const phasedNames = (report?.apt ?? [])
			.filter((u) => isPhased(u.status) && names.includes(u.name))
			.map((u) => u.name);

		pending = {
			kind,
			names,
			simulation,
			aheadOfRollout: phasedNames,
			needsAuthentication: true
		};
	}

	function requestSnaps(names: string[]) {
		pending = {
			kind: 'snaps',
			names,
			simulation: null,
			aheadOfRollout: [],
			needsAuthentication: true
		};
	}

	/** dnf's own dry-run guard runs in the helper immediately before it acts — nothing here is
	 *  previewed ahead of time, unlike `requestApt`. */
	function requestDnf(kind: 'dnf_all' | 'dnf_selected', names: string[]) {
		pending = {
			kind,
			names,
			simulation: null,
			aheadOfRollout: [],
			needsAuthentication: true
		};
	}

	/** pacman's own dry-run guard runs in the helper immediately before it acts, and there is
	 *  no selective form — see `PacmanUpdatesCard`'s doc comment. */
	function requestPacman(kind: 'pacman_all') {
		pending = {
			kind,
			names: [],
			simulation: null,
			aheadOfRollout: [],
			needsAuthentication: true
		};
	}

	function requestFlatpak(scope: 'user' | 'system') {
		pending = {
			kind: scope === 'user' ? 'flatpak_user' : 'flatpak_system',
			names: (report?.flatpaks ?? [])
				.filter((f) => f.installation === scope)
				.map((f) => f.reference),
			simulation: null,
			aheadOfRollout: [],
			needsAuthentication: scope === 'system'
		};
	}

	/** rpm-ostree's own service downloads the image; it asks for a password if its policy does. */
	function requestSystemImage() {
		pending = {
			kind: 'system_image',
			names: [],
			simulation: null,
			aheadOfRollout: [],
			needsAuthentication: false
		};
	}

	/**
	 * Homebrew is asked first what the upgrade comes to, one sort of package after the other:
	 * what it needs, and what needs it, move too. Without that answer there is no dialog.
	 */
	async function requestBrew(picked: Record<BrewKind, string[]>) {
		if (busy || loading || previewing || pending) return;
		const original = report;
		previewing = true;
		const plans: UpgradePlan[] = [];
		try {
			for (const kind of ['formula', 'cask'] as const) {
				if (picked[kind].length === 0) continue;
				const plan = await invoke<UpgradePlan>('preview_brew_upgrade', { kind, names: picked[kind] });
				if (plan.changes.length > 0) plans.push(plan);
			}
		} catch (cause) {
			toasts.error(tb(cause));
			return;
		} finally {
			previewing = false;
		}
		if (activeTab !== 'brew' || updatesScan.result !== original || pending) return;
		if (plans.length === 0) {
			toasts.success(t('There is nothing left to upgrade.'));
			await scan();
			return;
		}
		pending = {
			kind: 'brew',
			names: [...picked.formula, ...picked.cask],
			simulation: null,
			aheadOfRollout: [],
			plans,
			needsAuthentication: false
		};
	}

	/** Refreshing the index installs nothing, so it needs no preview — only the prompt. */
	async function refreshIndex() {
		work.running = true;
		try {
			const res = await invoke<string>('refresh_apt_index');
			toasts.success(res);
			await scan();
		} catch (cause) {
			toasts.error(tb(cause));
		} finally {
			work.running = false;
		}
	}

	/** dnf's own equivalent of `refreshIndex`: downloads metadata, installs nothing. */
	async function refreshDnfIndex() {
		work.running = true;
		try {
			const res = await invoke<string>('refresh_dnf_index');
			toasts.success(res);
			await scan();
		} catch (cause) {
			toasts.error(tb(cause));
		} finally {
			work.running = false;
		}
	}

	/** pacman's own equivalent of `refreshIndex` (`pacman -Sy`): downloads repository
	 *  databases, installs nothing. The card's own copy carries the partial-upgrade warning
	 *  every time it's shown — this function does not chain an upgrade automatically. */
	async function refreshPacmanIndex() {
		work.running = true;
		try {
			const res = await invoke<string>('refresh_pacman_index');
			toasts.success(res);
			await scan();
		} catch (cause) {
			toasts.error(tb(cause));
		} finally {
			work.running = false;
		}
	}

	/** `brew update`: downloads the index, and Homebrew's own new version with it. */
	async function refreshBrewIndex() {
		work.running = true;
		try {
			toasts.success(await invoke<string>('refresh_brew_index'));
			await scan();
		} catch (cause) {
			toasts.error(tb(cause));
		} finally {
			work.running = false;
		}
	}

	/** Applies exactly what the user reviewed, then re-scans so the list cannot lie. */
	async function confirm() {
		const change = pending;
		pending = null;
		if (!change || aptPreviewIssue(change)) return;

		work.running = true;
		let message: string | null = null;
		try {
			switch (change.kind) {
				case 'apt_all':
					message = await invoke<string>('upgrade_apt_all');
					break;
				case 'apt_selected':
					message = await invoke<string>('upgrade_apt_selected', { names: change.names });
					break;
				case 'snaps':
					message = await invoke<string>('refresh_snaps', { names: change.names });
					break;
				case 'flatpak_user':
					message = await invoke<string>('update_flatpak_user');
					break;
				case 'flatpak_system':
					message = await invoke<string>('update_flatpak_system');
					break;
				case 'dnf_all':
					message = await invoke<string>('upgrade_dnf_all');
					break;
				case 'dnf_selected':
					message = await invoke<string>('upgrade_dnf_selected', { names: change.names });
					break;
				case 'pacman_all':
					message = await invoke<string>('upgrade_pacman_all');
					break;
				case 'system_image':
					message = await invoke<string>('update_system_image');
					break;
				case 'brew':
					message = await invoke<string>('upgrade_brew', { plans: change.plans });
					break;
			}
			toasts.success(message!);
			await scan();
			void refreshFilesystems();
		} catch (cause) {
			// A refusal from the helper — the removal guard, for instance — arrives here, and
			// is shown as it was written rather than reworded into something vaguer.
			toasts.error(tb(cause));
			// Homebrew may have upgraded some of them before it stopped.
			if (change.kind === 'brew') await scan();
		} finally {
			work.running = false;
		}
	}

	/**
	 * What the machine on this tab does without CLeanux, and the one verb that belongs to it:
	 * downloading the package lists. That asks you to authenticate and installs nothing; the
	 * header's Refresh only re-reads what the package manager already knows.
	 */
	const facts = $derived.by((): MachineFact[] => {
		if (report === null) return [];
		const off = busy || previewing || loading;
		if (activeTab === 'system' && report.system && !report.system_error) {
			const image = report.system;
			const facts: MachineFact[] = [
				{ label: t('In use now'), text: image.name, code: image.running || undefined },
				{
					label: t('Automatic updates'),
					text: image.automatic
						? t('This machine downloads new versions by itself. They start when you restart.')
						: t('This machine does not download new versions by itself.')
				}
			];
			if (image.offered === null) {
				facts.push({
					label: t('Check now'),
					text: image.busy
						? t('The system is already working on an update. Try again when it has finished.')
						: t('Looks for a newer version and downloads it if there is one.'),
					action: { label: t('Look for an update…'), disabled: off || image.busy, run: requestSystemImage }
				});
			}
			return facts;
		}
		if (activeTab === 'apt' && report.apt_available) {
			return [
				{
					label: t('Package index'),
					text: `${sentence(indexAge(report.context.index_age_seconds))}.`,
					action: { label: t('Refresh index…'), disabled: off, run: refreshIndex }
				},
				{
					label: t('Security updates'),
					text: report.context.unattended_upgrades
						? t('Automatic security updates are enabled, so most of this installs itself without CLeanux.')
						: t('Automatic security updates are not enabled in APT.')
				}
			];
		}
		if (activeTab === 'dnf' && report.dnf_available) {
			return [
				{
					label: t('Package index'),
					text: t('This list comes from what dnf last downloaded.'),
					action: { label: t('Refresh index…'), disabled: off, run: refreshDnfIndex }
				}
			];
		}
		if (activeTab === 'pacman' && report.pacman_available) {
			return [
				{
					label: t('Package index'),
					text: t('Refreshing it without upgrading everything soon after risks a partial upgrade, a mixed state that Arch does not support. If you refresh here, upgrade all packages soon after.'),
					action: { label: t('Refresh index…'), disabled: off, run: refreshPacmanIndex }
				}
			];
		}
		if (activeTab === 'brew' && report.brew_available) {
			return [
				{
					label: t('Package index'),
					text: t('This list comes from what Homebrew last downloaded. Refreshing it also updates Homebrew itself.'),
					action: { label: t('Refresh index…'), disabled: off, run: refreshBrewIndex }
				}
			];
		}
		return [];
	});

	const sentence = (text: string) => text[0].toUpperCase() + text.slice(1);
</script>

<div class="updates">
	{#if !available}
		<p class="unavailable">
			{t('No supported package manager was found on this machine, so there is nothing here to show.')}
		</p>
	{:else}
		{#if busy}
			<StatusCallout
				tone="info"
				title={t('Working.')}
				message={t('This operation runs to completion and cannot be interrupted.')}
			/>
		{/if}

		{#if report === null && loading}
			<ProgressBar label={t('Scanning for updates')} caption={t('Checking installed package managers…')} />
			<Skeleton rows={7} />
		{:else if report === null && updatesScan.error}
			<EmptyState
				icon={RefreshCw}
				title={t('The automatic scan failed')}
				description={updatesScan.error}
			/>
		{:else if report === null}
			<EmptyState
				icon={RefreshCw}
				title={t('Nothing scanned yet')}
				description={t('Checking your package managers needs no authentication. Scan to see what is upgradable, what is held back, and what this machine already updates on its own.')}
			/>
		{:else}
			{#if report.context.reboot_required}
				<!-- First, because it is about updates already installed: they are not in use yet. -->
				<StatusCallout
					tone="warn"
					title={t('A restart is needed to finish an earlier update.')}
					message={[
						report.context.reboot_required_by.length > 0
							? t('Asked for by {names}.', { names: report.context.reboot_required_by.join(', ') })
							: '',
						t('Nothing will be restarted for you.')
					]
						.filter(Boolean)
						.join(' ')}
				/>
			{/if}

			{#if activeTab === 'system'}
				<SystemImageCard
					image={report.system ?? null}
					error={report.system_error}
					{loading}
					busy={busy || loading}
					onRequestDownload={requestSystemImage}
				/>
			{:else if activeTab === 'apt'}
				<AptUpdatesCard
					available={report.apt_available}
					upgrades={report.apt}
					error={report.apt_error}
					{loading}
					busy={busy || previewing || loading}
					onRequestUpgradeAll={() => requestApt('apt_all', [])}
					onRequestUpgradeSelected={(names) => requestApt('apt_selected', names)}
				/>
			{:else if activeTab === 'snap'}
				<SnapUpdatesCard
					available={report.snap_available}
					updates={report.snaps}
					error={report.snap_error}
					schedule={report.snap_schedule}
					{loading}
					{busy}
					onRequestRefresh={requestSnaps}
				/>
			{:else if activeTab === 'flatpak'}
				<FlatpakUpdatesCard
					available={report.flatpak_available}
					updates={report.flatpaks}
					error={report.flatpak_error}
					{loading}
					{busy}
					onRequestUpdateUser={() => requestFlatpak('user')}
					onRequestUpdateSystem={() => requestFlatpak('system')}
				/>
			{:else if activeTab === 'dnf'}
				<DnfUpdatesCard
					available={report.dnf_available ?? false}
					upgrades={report.dnf ?? null}
					error={report.dnf_error}
					{loading}
					{busy}
					onRequestUpgradeAll={() => requestDnf('dnf_all', [])}
					onRequestUpgradeSelected={(names) => requestDnf('dnf_selected', names)}
				/>
			{:else if activeTab === 'pacman'}
				<PacmanUpdatesCard
					available={report.pacman_available ?? false}
					upgrades={report.pacman ?? null}
					error={report.pacman_error}
					{loading}
					{busy}
					onRequestUpgradeAll={() => requestPacman('pacman_all')}
				/>
			{:else if activeTab === 'brew'}
				<BrewUpdatesCard
					available={report.brew_available ?? false}
					updates={report.brew ?? null}
					error={report.brew_error}
					{loading}
					busy={busy || previewing || loading}
					onRequestUpgrade={requestBrew}
				/>
			{/if}

			{#if facts.length > 0}
				<MachineFacts
					title={activeTab === 'system'
						? t('How this system updates')
						: activeTab === 'apt' ? t('What this machine already does on its own') : t('Where this list comes from')}
					{facts}
				/>
			{/if}
		{/if}
	{/if}
</div>

{#if pending}
	<UpdateConfirmDialog change={pending} onCancel={() => (pending = null)} onConfirm={confirm} />
{/if}

<style>
	.updates {
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
	}

	.unavailable {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}
</style>
