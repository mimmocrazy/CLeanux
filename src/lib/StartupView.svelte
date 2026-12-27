<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import { invoke } from '@tauri-apps/api/core';
	import { onMount } from 'svelte';
	import AutostartList from './AutostartList.svelte';
	import FootnoteBand from './FootnoteBand.svelte';
	import ProgressBar from './ProgressBar.svelte';
	import Skeleton from './Skeleton.svelte';
	import StartupConfirmDialog from './StartupConfirmDialog.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import UnitsList from './UnitsList.svelte';
	import { startupAvailability, startupScan } from './stores/scans.svelte';
	import { toasts } from './toasts.svelte';
	import type { AutostartEntry, StartupChange, StartupReport, Unit } from './types';

	/**
	 * The "Startup" and "Services" tabs: three mechanisms that all start things without being asked.
	 *
	 * **This view scans on mount, once per session.** One systemd enumeration is quick, so the
	 * inventory is offered rather than asked for. Both the availability probe and the report
	 * live in `stores/scans.svelte.ts`, not in this component, so a tab revisit renders from
	 * memory and issues no IPC — the component is destroyed by `{#key tab}`, the data is not.
	 *
	 * Whether systemd exists at all is asked once, because the answer cannot change while the
	 * app is open. The whole inventory is unprivileged, so scanning never raises an
	 * authentication prompt; only changing a *system* unit does.
	 *
	 * `section="startup"` shows the login items, `section="services"` both systemd scopes (Phase
	 * 31S). Phase 61C: both are ruled rows; search, the "cannot be changed" switch and Refresh
	 * live in the page header, which calls `rescan()` and reads `startupScan.pending`.
	 */
	interface Props {
		section: 'startup' | 'services';
		/** The page header's search. */
		search?: string;
		/** The page header's "Show units that cannot be changed" switch (Services only). */
		showUnchangeable?: boolean;
	}

	const { section, search = '', showUnchangeable = false }: Props = $props();

	const available = $derived(startupAvailability.available);
	const report = $derived(startupScan.result);
	const loading = $derived(startupScan.pending);
	let pending = $state<StartupChange | null>(null);

	onMount(async () => {
		try {
			if (!startupAvailability.probed) {
				startupAvailability.record(await invoke<boolean>('startup_available'));
			}
			if (startupAvailability.available && startupScan.result === null && !startupScan.pending) {
				void rescan();
			}
		} catch (cause) {
			toasts.error(tb(cause));
		}
	});

	/** Reads the inventory again. The page header's Refresh calls this. */
	export async function rescan() {
		const token = startupScan.begin();
		startupScan.pending = true;
		startupScan.error = null;
		try {
			startupScan.set(await invoke<StartupReport>('scan_startup'), token);
		} catch (cause) {
			if (!startupScan.current(token)) return;
			// With nothing on screen the failure is the page; over a list, a toast is enough.
			if (startupScan.result === null) startupScan.error = tb(cause);
			else toasts.error(tb(cause));
		} finally {
			if (startupScan.current(token)) startupScan.pending = false;
		}
	}

	const notes = $derived(
		section === 'startup'
			? [
					{
						mark: '',
						text: t("Turning one off never uninstalls anything: it writes Hidden=true into your own ~/.config/autostart. The distribution's files are never modified, so turning it on again restores exactly what was there.")
					}
				]
			: [
					{
						mark: '1',
						text: t('Boot time is what systemd-analyze blame measured for that unit at the last boot. It is not how much sooner the machine would be usable without it: units start in parallel, and a simple service counts as started the moment it is spawned.')
					}
				]
	);

	function requestUnitChange(unit: Unit, enable: boolean) {
		pending = {
			kind: unit.scope === 'system' ? 'system_unit' : 'user_unit',
			id: unit.id,
			label: unit.description || unit.id,
			enable,
			triggeredBy: unit.triggered_by,
			requiredBy: unit.required_by,
			active: unit.active
		};
	}

	function requestAutostartChange(entry: AutostartEntry, enable: boolean) {
		pending = {
			kind: 'autostart',
			id: entry.id,
			label: entry.name,
			enable,
			triggeredBy: [],
			requiredBy: [],
			// A login item is a one-shot launch, not a service with an activation state: this
			// app has no way to know whether what it started is still running, and claiming
			// either way would be an invention.
			active: false
		};
	}

	/** Applies exactly the change the user reviewed, then re-scans so the list cannot lie. */
	async function confirm() {
		const change = pending;
		pending = null;
		if (!change) return;

		const command = {
			autostart: 'set_autostart_enabled',
			user_unit: 'set_user_unit',
			system_unit: 'set_system_unit'
		}[change.kind];

		try {
			// The backend's own sentence is shown unchanged: it is the half that knows which
			// file was written, and rewording it here would only add a chance to be wrong.
			const res = await invoke<string>(command, { id: change.id, enabled: change.enable });
			toasts.success(res);
			await rescan();
		} catch (cause) {
			toasts.error(tb(cause));
		}
	}
</script>

<div class="startup">
	{#if !available}
		<p class="empty">
			{t("This machine does not have systemd, so there is nothing here to show. CLeanux does not guess at another init system's configuration.")}
		</p>
	{:else if report === null && startupScan.error && !loading}
		<StatusCallout tone="error" title={t('The startup items could not be read')} message={startupScan.error} onRetry={rescan} />
	{:else if report === null && loading}
		<ProgressBar label={t('Scanning startup items')} caption={t('Reading login items and systemd units…')} />
		<Skeleton rows={6} />
	{:else if report === null}
		<p class="empty">{t('Nothing scanned yet. Reading this list needs no authentication.')}</p>
	{:else}
		{#if section === 'startup'}
			<AutostartList
				entries={report.autostart}
				error={report.autostart_error}
				desktop={report.desktop}
				{search}
				onRequestChange={requestAutostartChange}
			/>
		{:else}
			<UnitsList
				title={t('In your session')}
				subtitle={t('systemd user units. Changing one needs no authentication — they are yours.')}
				units={report.user_units}
				error={report.user_units_error}
				needsAuthentication={false}
				{search}
				{showUnchangeable}
				onRequestChange={requestUnitChange}
			/>

			<UnitsList
				title={t('At boot')}
				subtitle={t('systemd system units, started before anyone logs in.')}
				units={report.system_units}
				error={report.system_units_error}
				needsAuthentication={true}
				{search}
				{showUnchangeable}
				onRequestChange={requestUnitChange}
			/>
		{/if}

		<FootnoteBand {notes} />
	{/if}
</div>

{#if pending}
	<StartupConfirmDialog change={pending} onCancel={() => (pending = null)} onConfirm={confirm} />
{/if}

<style>
	.startup {
		container: startup / inline-size;
		display: flex;
		flex-direction: column;
		gap: var(--space-7);
	}

	.empty {
		margin: 0;
		max-width: 60ch;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}
</style>
