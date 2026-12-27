<script lang="ts">
	import { tb } from './i18n/backend';
	import { invoke } from '@tauri-apps/api/core';
	import { onMount } from 'svelte';
	import FlatpakUnusedList from './FlatpakUnusedList.svelte';
	import PackageCleanupConfirmDialog from './PackageCleanupConfirmDialog.svelte';
	import SnapRevisionsList from './SnapRevisionsList.svelte';
	import {
		ensureScanned,
		flatpakScan,
		packageManagers,
		snapScan,
		refreshFilesystems
	} from './stores/scans.svelte';
	import type {
		FlatpakReport,
		ManagerAvailability,
		SnapReport,
		SnapRevision,
		UnusedRef
	} from './types';
	import { toasts } from './toasts.svelte';

	/**
	 * Cleaner › Packages: old snap revisions and unused Flatpak runtimes — what two package
	 * managers keep after an update, not anything the user installed on purpose.
	 *
	 * Phase 61C moved the installed-applications list (Phase 33's uninstaller) out of here to
	 * Applications › Installed: an app you have is not something left behind.
	 *
	 * This owns its own state rather than having it hoisted into `App.svelte`: two features, each
	 * with a scan and a confirmation, shared with nothing else. The one thing the page header
	 * needs from here is `refresh()`; it reads busy and "updated" from the two stores.
	 *
	 * **Both scans run on mount, once per session** — unprivileged and read-only, and a tab that
	 * opens saying "Nothing scanned yet" about the machine it is showing is worse than a few
	 * seconds' wait. `ensureScanned` shares the flight, so a revisit renders from the stores.
	 */
	const availability = $derived<ManagerAvailability>({
		flatpak: packageManagers.flatpak,
		snap: packageManagers.snap,
		dnf: packageManagers.dnf,
		pacman: packageManagers.pacman,
		dpkg: packageManagers.dpkg
	});

	const snapReport = $derived(snapScan.result);
	const flatpakReport = $derived(flatpakScan.result);

	let pendingSnap = $state<SnapRevision[] | null>(null);
	let pendingFlatpak = $state<{ installation: 'user' | 'system'; refs: UnusedRef[] } | null>(
		null
	);

	let snapList = $state<SnapRevisionsList | null>(null);

	onMount(async () => {
		if (!packageManagers.probed) {
			try {
				packageManagers.record(await invoke<ManagerAvailability>('package_managers_available'));
			} catch (cause) {
				// A failure here must not hide the cards behind an error: the honest fallback is
				// "we could not tell", which is what `false` already renders as.
				toasts.error(tb(cause));
			}
		}
		if (packageManagers.snap) void ensureScanned(snapScan, 'scan_snap_revisions');
		if (packageManagers.flatpak) void ensureScanned(flatpakScan, 'scan_flatpak_unused');
	});

	/**
	 * A manual scan goes through the store's own `pending`, so the page header's refresh spins
	 * for it too. A failure with nothing listed yet becomes the list's error, with "Try again";
	 * with an earlier list on screen it is a toast and that list stays.
	 */
	interface Scannable<T> {
		result: T | null;
		pending: boolean;
		error: string | null;
		begin(): number;
		current(token?: number): boolean;
		set(result: T, token?: number): void;
	}

	async function scan<T>(store: Scannable<T>, command: string) {
		const token = store.begin();
		store.pending = true;
		store.error = null;
		try {
			store.set(await invoke<T>(command), token);
		} catch (cause) {
			if (!store.current(token)) return;
			if (store.result === null) store.error = tb(cause);
			else toasts.error(tb(cause));
		} finally {
			if (store.current(token)) store.pending = false;
		}
	}

	const scanSnap = () => scan<SnapReport>(snapScan, 'scan_snap_revisions');
	const scanFlatpak = () => scan<FlatpakReport>(flatpakScan, 'scan_flatpak_unused');

	/** The page header's refresh: both managers this machine has, side by side. */
	export function refresh() {
		if (packageManagers.snap) void scanSnap();
		if (packageManagers.flatpak) void scanFlatpak();
	}

	async function confirmSnapRemoval() {
		const revisions = pendingSnap ?? [];
		pendingSnap = null;
		if (revisions.length === 0) return;

		try {
			const res = await invoke<string>('remove_snap_revisions', {
				selectors: revisions.map((revision) => revision.selector)
			});
			toasts.success(res);
			snapList?.clearSelection();
			await scanSnap();
			void refreshFilesystems();
		} catch (cause) {
			toasts.error(tb(cause));
		}
	}

	async function confirmFlatpakCleanup() {
		const pending = pendingFlatpak;
		pendingFlatpak = null;
		if (!pending) return;

		try {
			const res = await invoke<string>(
				pending.installation === 'user' ? 'clean_flatpak_user' : 'clean_flatpak_system'
			);
			toasts.success(res);
			await scanFlatpak();
			void refreshFilesystems();
		} catch (cause) {
			toasts.error(tb(cause));
		}
	}
</script>

<div class="packages">
	<SnapRevisionsList
		bind:this={snapList}
		available={availability.snap}
		revisions={snapReport?.revisions ?? null}
		totalBytes={snapReport?.total_bytes ?? 0}
		loading={snapScan.pending}
		error={snapScan.error}
		onScan={scanSnap}
		onRequestRemove={(revisions) => (pendingSnap = revisions)}
	/>

	<FlatpakUnusedList
		available={availability.flatpak}
		report={flatpakReport}
		loading={flatpakScan.pending}
		error={flatpakScan.error}
		onScan={scanFlatpak}
		onRequestClean={(installation, refs) => (pendingFlatpak = { installation, refs })}
	/>
</div>

{#if pendingSnap}
	<PackageCleanupConfirmDialog
		revisions={pendingSnap}
		onCancel={() => (pendingSnap = null)}
		onConfirm={confirmSnapRemoval}
	/>
{/if}

{#if pendingFlatpak}
	<PackageCleanupConfirmDialog
		refs={pendingFlatpak.refs}
		installation={pendingFlatpak.installation}
		onCancel={() => (pendingFlatpak = null)}
		onConfirm={confirmFlatpakCleanup}
	/>
{/if}

<style>
	.packages {
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
	}
</style>
