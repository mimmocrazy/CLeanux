import { t } from '../i18n/index.svelte';
import { tb } from '../i18n/backend';
import { invoke } from '@tauri-apps/api/core';
import { diskShape } from './diskShape.svelte';
import { cleanupScan, devCacheScan, largeFilesScan, leftoversScan, refreshFilesystems } from './scans.svelte';
import { CATEGORY_TITLES, deleteOrder, type CleanupGroup } from '../cleanerItems';
import { toasts } from '../toasts.svelte';
import type {
	CleanupCategory,
	CleanupReport,
	DevCacheReport,
	LargeFileItem,
	LeftoverReport,
	ResidualPackage
} from '../types';

/**
 * A failed scan with nothing on screen yet becomes the page — an error and "Try again" — rather
 * than an empty list that reads as "nothing found". With an earlier result still shown, the
 * failure is a toast and the result stays, since it is still the last thing actually read.
 */
function failed(store: { result: unknown; error: string | null }, cause: unknown): void {
	if (store.result === null) store.error = tb(cause);
	else toasts.error(tb(cause));
}

/** Which of the four independent reports a category's items came from. */
function reportOf(category: CleanupCategory): 'cleanup' | 'dev' | 'leftovers' | 'large' {
	if (category === 'dev_cache') return 'dev';
	if (category === 'leftover_app_data') return 'leftovers';
	if (category === 'large_files') return 'large';
	return 'cleanup';
}

/**
 * The Cleaner tab's four scans, their preview/confirm/delete flow, and dpkg's residual-config
 * purge flow alongside them.
 *
 * Phase 43 lifts this out of `App.svelte` as part of turning the root component into a pure
 * composition root — behavior is unchanged from what was previously component-local state and
 * functions. The four scan results themselves still live in the shared `ScanStore` singletons
 * from `scans.svelte.ts` (Home's dashboard card and Smart Scan read the same `cleanupScan`), so
 * this class only adds the manual-refresh loading flags and the preview/confirm/delete
 * orchestration around them.
 *
 * `confirmCleanupDelete`/`confirmPurge` take an optional callback fired right after a successful
 * delete/purge — `App.svelte` uses it to clear the corresponding view's own selection
 * (`cleanupView?.clearSelection(...)`, `dpkgView?.clearSelection()`), which needs a `bind:this`
 * ref this store cannot hold.
 */
class CleanupOrchestration {
	// --- Cache, Trash, apt archives ---------------------------------------------------------

	get cleanupReport(): CleanupReport | null {
		return cleanupScan.result;
	}
	get cleanupLoading(): boolean {
		return cleanupScan.pending;
	}
	get cleanupError(): string | null {
		return cleanupScan.error;
	}

	/** Scans cache, Trash and apt's archive cache. Always a forced re-scan — for the Refresh
	 *  button and for re-scanning after a delete, neither of which may be satisfied by a stale
	 *  cached result the way an auto-scan's `ensureScanned` would. */
	async scanCleanup(): Promise<void> {
		const token = cleanupScan.begin();
		cleanupScan.pending = true;
		cleanupScan.error = null;
		try {
			cleanupScan.set(await invoke<CleanupReport>('scan_cleanup'), token);
		} catch (cause) {
			if (cleanupScan.current(token)) failed(cleanupScan, cause);
		} finally {
			if (cleanupScan.current(token)) cleanupScan.pending = false;
		}
		await refreshFilesystems();
	}

	// --- Developer Environments --------------------------------------------------------------

	get devCacheReport(): DevCacheReport | null {
		return devCacheScan.result;
	}
	get devCacheError(): string | null {
		return devCacheScan.error;
	}
	get devCacheLoading(): boolean {
		return devCacheScan.pending;
	}

	/** Scans for forgotten Node/Rust/Python build and cache directories under `$HOME`. Always a
	 *  forced re-scan, same rationale as `scanCleanup`. Never called on app mount — it is the
	 *  slowest scan in the app — but `CleanupView`'s own `$effect` calls this once on first entry
	 *  to the `dev` sub-tab, in addition to its manual Refresh button. */
	async scanDevCaches(): Promise<void> {
		const token = devCacheScan.begin();
		devCacheScan.pending = true;
		devCacheScan.error = null;
		try {
			devCacheScan.set(await invoke<DevCacheReport>('scan_dev_caches'), token);
		} catch (cause) {
			if (devCacheScan.current(token)) failed(devCacheScan, cause);
		} finally {
			if (devCacheScan.current(token)) devCacheScan.pending = false;
		}
		await refreshFilesystems();
	}

	// --- Leftover App Data -------------------------------------------------------------------

	get leftoversReport(): LeftoverReport | null {
		return leftoversScan.result;
	}
	get leftoversError(): string | null {
		return leftoversScan.error;
	}
	get leftoversLoading(): boolean {
		return leftoversScan.pending;
	}

	/** Checks `~/snap/` and `~/.var/app/` against what Snap/Flatpak currently report as
	 *  installed. Always a forced re-scan, same rationale as `scanCleanup`. Never called on app
	 *  mount, same as `scanDevCaches` — but `CleanupView`'s own `$effect` calls this once on
	 *  first entry to the `leftovers` sub-tab, in addition to its manual Refresh button. */
	async scanLeftovers(): Promise<void> {
		const token = leftoversScan.begin();
		leftoversScan.pending = true;
		leftoversScan.error = null;
		try {
			leftoversScan.set(await invoke<LeftoverReport>('scan_leftover_app_data'), token);
		} catch (cause) {
			if (leftoversScan.current(token)) failed(leftoversScan, cause);
		} finally {
			if (leftoversScan.current(token)) leftoversScan.pending = false;
		}
		await refreshFilesystems();
	}

	// --- Large & Old Files --------------------------------------------------------------------

	get largeFilesReport(): LargeFileItem[] | null {
		return largeFilesScan.result;
	}
	get largeFilesError(): string | null {
		return largeFilesScan.error;
	}
	get largeFilesLoading(): boolean {
		return largeFilesScan.pending;
	}

	/** Scans Downloads, Documents, Music, Pictures, Videos and Desktop for files at or above
	 *  `minSizeBytes`. Always a forced re-scan, same rationale as `scanCleanup`. Never called on
	 *  app mount, same as `scanDevCaches`/`scanLeftovers` — but `CleanupView`'s own `$effect`
	 *  calls this once on first entry to the `bigfiles` sub-tab, in addition to its manual
	 *  Refresh button. */
	async scanLargeFiles(minSizeBytes: number): Promise<void> {
		const token = largeFilesScan.begin();
		largeFilesScan.pending = true;
		largeFilesScan.error = null;
		try {
			largeFilesScan.set(await invoke<LargeFileItem[]>('scan_large_files', { minSizeBytes }), token);
		} catch (cause) {
			if (largeFilesScan.current(token)) failed(largeFilesScan, cause);
		} finally {
			if (largeFilesScan.current(token)) largeFilesScan.pending = false;
		}
		await refreshFilesystems();
	}

	// --- Preview / confirm / delete, all four categories --------------------------------------

	/**
	 * Phase 61C: one selection across the Cleaner's four scanned tabs, reviewed in one preview —
	 * handed over as one group per category, because each category is still its own request,
	 * validated on its own by the backend.
	 */
	pendingCleanup = $state<CleanupGroup[] | null>(null);

	requestCleanupDelete(groups: CleanupGroup[]): void {
		const ordered = deleteOrder(groups);
		this.pendingCleanup = ordered.length > 0 ? ordered : null;
	}

	cancelCleanupDelete(): void {
		this.pendingCleanup = null;
	}

	/**
	 * Deletes exactly the groups the user reviewed and confirmed, one request per category, in
	 * the order the preview listed them — the ones that ask for a password last. Then re-scans
	 * each report a confirmed delete touched, once (a refused one changed nothing to re-read, the
	 * same rule as before the selection was shared): the four reports are independent, so deleting from one
	 * must not force-refresh the others.
	 *
	 * A failure is that category's alone. The others still run, every outcome is said on its
	 * own, and `onDeleted` fires only for a category the backend confirmed — so a selection the
	 * backend refused stays selected, ready to be looked at again rather than silently dropped.
	 *
	 * `largeFilesMinSizeBytes` is only used when `large_files` is among the groups; callers that
	 * never delete from that category may omit it.
	 */
	async confirmCleanupDelete(
		largeFilesMinSizeBytes?: number,
		onDeleted?: (category: CleanupCategory) => void
	): Promise<void> {
		if (!this.pendingCleanup) return;
		const groups = this.pendingCleanup;
		this.pendingCleanup = null;

		const touched = new Set<'cleanup' | 'dev' | 'leftovers' | 'large'>();
		for (const { category, items } of groups) {
			try {
				const res = await invoke<string>('delete_cleanup_items', {
					category,
					paths: items.map((item) => item.path)
				});
				toasts.success(tb(res));
				touched.add(reportOf(category));
				diskShape.forget(items);
				onDeleted?.(category);
			} catch (cause) {
				toasts.error(
					groups.length === 1
						? t('Could not delete: {cause}', { cause: tb(cause) })
						: t('Could not delete from {place}: {cause}', { place: CATEGORY_TITLES[category], cause: tb(cause) })
				);
			}
		}

		if (touched.has('cleanup')) await this.scanCleanup();
		if (touched.has('dev')) await this.scanDevCaches();
		if (touched.has('leftovers')) await this.scanLeftovers();
		if (touched.has('large')) await this.scanLargeFiles(largeFilesMinSizeBytes ?? 0);
	}

	// --- dpkg residual configs -----------------------------------------------------------------

	residualPackages = $state<ResidualPackage[] | null>(null);
	/** When `residualPackages` was written — Phase 61C, for the header's "updated 14:02". */
	residualUpdatedAt = $state<Date | null>(null);
	/** A failed scan with no list on screen yet — the page shows it with "Try again", the same
	 *  rule `failed()` applies to the four `ScanStore` scans. */
	residualError = $state<string | null>(null);
	dpkgLoading = $state(false);
	pendingPurge = $state<ResidualPackage[] | null>(null);
	/** Same capture-before-await, apply-only-if-still-current guard as `ScanStore`, inlined here
	 *  since `residualPackages` is a plain field rather than a `ScanStore` — identical shape to
	 *  `DiskView.svelte::open()`'s own inline counter. */
	private residualGeneration = 0;

	/** Reads dpkg's database for packages removed but never purged. Only on request. */
	async scanResidualConfigs(): Promise<void> {
		this.dpkgLoading = true;
		const generation = ++this.residualGeneration;
		try {
			const result = await invoke<ResidualPackage[]>('scan_residual_configs');
			if (generation === this.residualGeneration) {
				this.residualPackages = result;
				this.residualUpdatedAt = new Date();
				this.residualError = null;
			}
		} catch (cause) {
			if (generation !== this.residualGeneration) return;
			if (this.residualPackages === null) this.residualError = tb(cause);
			else toasts.error(tb(cause));
		} finally {
			if (generation === this.residualGeneration) this.dpkgLoading = false;
		}
	}

	requestPurge(packages: ResidualPackage[]): void {
		this.pendingPurge = packages;
	}

	cancelPurge(): void {
		this.pendingPurge = null;
	}

	/** Purges exactly the packages the user reviewed and confirmed, then re-scans. */
	async confirmPurge(onPurged?: () => void): Promise<void> {
		if (!this.pendingPurge) return;
		const packages = this.pendingPurge;
		this.pendingPurge = null;

		try {
			const res = await invoke<string>('purge_residual_configs', {
				selectors: packages.map((pkg) => pkg.selector)
			});
			toasts.success(tb(res));
			onPurged?.();
			await this.scanResidualConfigs();
			await refreshFilesystems();
		} catch (cause) {
			toasts.error(t('Could not purge: {cause}', { cause: tb(cause) }));
		}
	}
}

export const cleanupOrchestration = new CleanupOrchestration();
