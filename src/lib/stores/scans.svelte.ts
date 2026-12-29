import { tb } from '../i18n/backend';
import { invoke } from '@tauri-apps/api/core';
import type {
	CleanupReport,
	ContainerListing,
	DevCacheReport,
	Distro,
	DockerStatus,
	Filesystem,
	BrewCleanup,
	FlatpakReport,
	InstalledApp,
	LargeFileItem,
	LeftoverReport,
	Reclaimable,
	SnapReport,
	SocketScan,
	StartupReport,
	UpdateReport,
	UnreadSource
} from '../types';

/**
 * Scan results that outlive the tab they belong to.
 *
 * `App.svelte` wraps its tab panel in `{#key tab}`, which destroys and recreates the whole
 * component on every switch. That is what gives the crossfade something to fade, and it is
 * worth keeping — but it also resets every `$state` the view owned, so a view that scanned on
 * mount scanned again on every revisit. Six tabs, one round trip: the app re-read the systemd
 * inventory, re-listed every socket, re-queried three package managers and re-walked the home
 * directory, to redraw screens it had already drawn.
 *
 * So the *data* moves out of the component and the component stays disposable. Module-level
 * runes, following `toasts.svelte.ts`: a class holding `$state`, exported as a singleton.
 * Views read and write these instead of owning local state, and a revisit re-renders from
 * memory with no IPC at all.
 *
 * **In-memory only, and for the session only.** Nothing here is persisted. A scan describes a
 * machine as it was at a moment; writing it to disk would mean showing yesterday's ports as
 * today's on the next launch, and the point of caching is to avoid repeating work in one
 * sitting, not to remember conclusions past the point they are true.
 *
 * The Disk tab is deliberately absent. Its tree already lives in the Rust backend and is
 * fetched a level at a time; mirroring hundreds of megabytes of nodes into a frontend store
 * would duplicate memory to save nothing. `DiskView` calls `last_disk_scan` instead, which is
 * the same idea one process further down.
 */
export class ScanStore<T> {
	/** What the last successful scan returned. `null` means it has not run this session. */
	result = $state<T | null>(null);
	/** When `result` was written — Phase 61C, for "updated 14:02" and "From the scan at 14:02".
	 *  `null` exactly when `result` is. */
	updatedAt = $state<Date | null>(null);
	/** True while the current scan is in flight. */
	pending = $state(false);
	/** The message from the last auto-scan failure. Cleared by the next attempt or `set()`. */
	error = $state<string | null>(null);
	/** Not reactive on purpose — it exists so concurrent callers share one `invoke`, not to render. */
	inFlight: Promise<T | null> | null = null;

	/**
	 * Guards against a manual re-scan racing another one the app itself just triggered — the
	 * same capture-before-await, apply-only-if-still-current pattern `processRefresh.svelte.ts`
	 * (Phase 42) and `DiskView.svelte::open()` (Phase 52) established, generalized here since
	 * every guarded call site already funnels its write through this class.
	 */
	private generation = 0;

	/** Call right before starting a manual scan's `invoke()`; pass the returned token to `set`/`clear`. */
	begin(): number {
		// A forced refresh supersedes a mount-time read, including its completion handler.
		if (this.inFlight) {
			this.inFlight = null;
			this.pending = false;
		}
		return ++this.generation;
	}

	/** Untagged writes (such as the Ports identification merge) apply unconditionally. */
	current(token?: number): boolean {
		return token === undefined || token === this.generation;
	}

	set(result: T, token?: number) {
		if (!this.current(token)) return;
		this.result = result;
		this.updatedAt = new Date();
		this.error = null;
	}

	/** After a destructive action the stored result describes a system that no longer exists. */
	clear(token?: number) {
		if (!this.current(token)) return;
		this.generation++;
		this.result = null;
		this.updatedAt = null;
		this.pending = false;
		this.error = null;
		this.inFlight = null;
	}
}

/**
 * Runs `invoke(command)` into `store` once per session, sharing one flight across concurrent
 * callers — Home and a tab can both want the same scan on mount without issuing it twice.
 *
 * Fire-and-forget by design: callers are expected to `void` this rather than await it, so a
 * failure must never throw back into a caller that never asked to be told. It lands on
 * `store.error` instead, for whichever card wants to show it.
 */
export async function ensureScanned<T>(store: ScanStore<T>, command: string): Promise<T | null> {
	if (store.result !== null) return store.result;
	if (store.inFlight) return store.inFlight;

	// A manual refresh can already be filling the empty store on a tab switch.
	if (store.pending) return null;
	const token = store.begin();
	store.pending = true;
	store.error = null;

	const flight = (async () => {
		try {
			const result = await invoke<T>(command);
			if (!store.current(token)) return null;
			store.set(result, token);
			return result;
		} catch (cause) {
			if (store.current(token)) store.error = tb(cause);
			return null;
		} finally {
			if (store.current(token)) {
				store.pending = false;
				store.inFlight = null;
			}
		}
	})();

	if (store.pending && store.current(token)) store.inFlight = flight;
	return flight;
}

/**
 * A one-shot "does this even exist here" probe.
 *
 * Separate from the scan because it answers a different question and has a different lifetime:
 * whether systemd or snap is installed does not change while the app is open, so it is asked
 * once per session rather than once per tab visit. `probed` and `available` are two fields on
 * purpose — before the first probe the honest state is "not asked yet", which is not the same
 * as "not installed" and must not render as it.
 */
class AvailabilityProbe {
	probed = $state(false);
	available = $state(true);

	record(available: boolean) {
		this.available = available;
		this.probed = true;
	}

	reset() {
		this.probed = false;
		this.available = true;
	}
}

/** Two flags rather than one: "not installed" and "not asked yet" are different answers. */
class ManagerProbe {
	probed = $state(false);
	flatpak = $state(false);
	snap = $state(false);
	/** Phase 46 gave this a real listing scan; Phase 47 gave it real privileged uninstall. */
	dnf = $state(false);
	/** Phase 48 gave this a real listing scan (Phase 49 will add privileged actions). */
	pacman = $state(false);
	/** Added in Phase 46, alongside `dnf`: apt/dpkg was assumed present unconditionally until
	 *  a second installed-apps backend existed to make that assumption visible. */
	dpkg = $state(false);
	/** Silverblue or Bluefin: the system is one image, and dnf does not manage it. */
	systemImage = $state(false);
	brew = $state(false);

	record(
		availability:
			| { flatpak: boolean; snap: boolean; dnf: boolean; pacman: boolean; dpkg: boolean; system_image?: boolean; brew?: boolean }
			| null
			| undefined
	) {
		// Defensive against a malformed or missing response, the same way `DistroProbe.record`
		// below is: a real `package_managers_available` call always resolves to this exact
		// shape, but an IPC layer can still misbehave, and "asked, got nothing usable" should
		// read as "everything unavailable" rather than throw and leave `probed` stuck `false`.
		this.flatpak = availability?.flatpak ?? false;
		this.snap = availability?.snap ?? false;
		this.dnf = availability?.dnf ?? false;
		this.pacman = availability?.pacman ?? false;
		this.dpkg = availability?.dpkg ?? false;
		this.systemImage = availability?.system_image ?? false;
		this.brew = availability?.brew ?? false;
		this.probed = true;
	}

	reset() {
		this.probed = false;
		this.flatpak = false;
		this.snap = false;
		this.dnf = false;
		this.pacman = false;
		this.dpkg = false;
		this.systemImage = false;
		this.brew = false;
	}
}

/**
 * The one-shot distro-family probe (Phase 45).
 *
 * Same "probed vs. not asked yet" shape as {@link AvailabilityProbe}, but holds a `Distro`
 * value rather than a boolean — `family` defaults to `'Unknown'` before the first probe, which
 * is never rendered as a real answer because `probed` gates that.
 */
class DistroProbe {
	probed = $state(false);
	distro = $state<Distro>({ family: 'Unknown', raw: '' });

	record(distro: Distro) {
		this.distro = distro;
		this.probed = true;
	}

	reset() {
		this.probed = false;
		this.distro = { family: 'Unknown', raw: '' };
	}
}

/** Ports: `/proc/net` and nothing else. Cheap enough to scan on mount — see the policy table. */
export const portsScan = new ScanStore<SocketScan>();

/** Startup: one systemd enumeration. Also cheap enough to scan on mount. */
export const startupScan = new ScanStore<StartupReport>();
export const startupAvailability = new AvailabilityProbe();

/**
 * Updates: apt + snapd + flatpak.
 *
 * Phase 23A: scanned on mount via `ensureScanned`, once per session — read-only and a few
 * seconds at most, so a tab that opens saying nothing about the machine is worse than the wait.
 * Refresh still forces a fresh measurement outside this cache.
 */
export const updatesScan = new ScanStore<UpdateReport>();
export const updatesAvailability = new AvailabilityProbe();

/**
 * Cache, Trash and apt archives.
 *
 * Added in 19E, and for a second reason on top of the caching one: the Home dashboard now
 * shows how much is reclaimable, and it must show *the* answer rather than its own. Smart
 * Scan and the Cleaner tab both call `scan_cleanup`, so before this they could hold two
 * numbers measured seconds apart and disagree on screen. One store, one answer, and whichever
 * of the two ran last is the one both surfaces read.
 */
export const cleanupScan = new ScanStore<CleanupReport>();

/**
 * Phase 25A's "Developer Environments" — Node/Rust/Python build and cache directories under
 * `$HOME`. Kept in its own store, not folded into `cleanupScan`, because it is never scanned
 * on app mount: `ensureScanned` is never called for it, only `App.svelte`'s manual
 * `scanDevCaches`. Phase 35 has `CleanupView` call that same function once on first entry to
 * the `dev` sub-tab, but the store itself still isn't touched at app-mount time — the store
 * still exists so the result survives a tab revisit, same as every other scan here.
 */
export const devCacheScan = new ScanStore<DevCacheReport>();

/**
 * Phase 25B's "Leftover App Data" — Snap/Flatpak per-app data left behind under `$HOME`
 * after the app itself was removed. Same shape and same reasoning as `devCacheScan`: never
 * scanned on app mount, `ensureScanned` is never called for it, only `App.svelte`'s manual
 * `scanLeftovers` — which Phase 35 now also fires once on first entry to the `leftovers`
 * sub-tab.
 */
export const leftoversScan = new ScanStore<LeftoverReport>();

/**
 * Phase 25C's "Large & Old Files" — large files under Downloads, Documents, Music, Pictures,
 * Videos and Desktop. Same shape and same reasoning as `devCacheScan`/`leftoversScan`: never
 * scanned on app mount, `ensureScanned` is never called for it, only `App.svelte`'s manual
 * `scanLargeFiles` — which Phase 35 now also fires once on first entry to the `bigfiles`
 * sub-tab. Holds `LargeFileItem[]` directly — the flat, already largest-first list the backend
 * returns — not a report grouped by folder.
 */
export const largeFilesScan = new ScanStore<LargeFileItem[]>();

/**
 * Apps & runtimes: two independent scans behind one probe.
 *
 * Phase 23A: each scans on mount via `ensureScanned`, once per session, for whichever manager
 * the probe found. Refresh still forces a fresh measurement outside this cache.
 */
export const snapScan = new ScanStore<SnapReport>();
export const flatpakScan = new ScanStore<FlatpakReport>();
export const brewCleanupScan = new ScanStore<BrewCleanup>();
export const packageManagers = new ManagerProbe();

/**
 * Phase 45: which distro family this machine belongs to. Probed once at startup in
 * `App.svelte`'s `onMount`, alongside `preferences.load()` — the same "ask once, keep for the
 * session" lifetime as `packageManagers` above, since a running process's distro never changes.
 */
export const distro = new DistroProbe();

/**
 * Phase 33's unified uninstaller — one list spanning apt, snap and both Flatpak
 * installations. Scanned on mount via `ensureScanned`, once per session, same as
 * `snapScan`/`flatpakScan`: unprivileged and read-only, so a card that opens saying
 * nothing about the machine is worse than the wait. Unlike those two it needs no
 * availability probe first — `scan_installed_apps` degrades gracefully on its own when a
 * given manager is missing, the same way `PackagesView` already treats one.
 */
export const installedAppsScan = new ScanStore<InstalledApp[]>();

/** Homebrew's own part of that list. Its first answer can take seconds, so the rest does not wait. */
export const brewAppsScan = new ScanStore<InstalledApp[]>();

/** The sources that could not say what is installed: `scan_installed_apps` lists nothing from them. */
export const unreadAppsScan = new ScanStore<UnreadSource[]>();

/** Everything installed, as far as it has been read. `null` until the first list is in. */
export function installedAppsSoFar(): InstalledApp[] | null {
	if (installedAppsScan.result === null) return null;
	return [...installedAppsScan.result, ...(brewAppsScan.result ?? [])];
}

/**
 * Docker: the status and the container listing, and nothing live.
 *
 * The stats stream is **not** cached and never will be. It is a subscription whose lifetime is
 * the component's — `listen` on mount, `unlisten` and `stop_container_stream` on unmount —
 * and a cached subscription is a leaked one: the daemon would keep reading cgroups once a
 * second for a tab nobody is looking at, which is the exact cost the unmount handler exists to
 * stop. The sparkline histories go with it, so they restart empty on revisit rather than
 * showing a gap they cannot account for.
 */
export const dockerStatus = new ScanStore<DockerStatus>();
export const dockerListing = new ScanStore<ContainerListing>();
export const dockerReclaimable = new ScanStore<Reclaimable>();

/**
 * Phase 51: `list_filesystems` was the one read-only scan in the app that never joined this
 * pattern — `HomeView` and `DiskView` each kept a local copy and independently re-invoked it
 * on every mount, so bouncing between the two tabs re-read the mount table repeatedly for
 * data that can itself take a second on a machine with a mount that will not answer. Scanned
 * on mount via `ensureScanned`, once per session, same as `installedAppsScan`.
 */
export const filesystemsScan = new ScanStore<Filesystem[]>();

/**
 * Reads the mount table again. Called after everything that changes how much is in use, and by
 * every Refresh next to a figure of it: "Free" must be a measurement, never what it was before.
 * A reading that fails leaves the last one, which is still the last thing measured.
 */
export async function refreshFilesystems(): Promise<void> {
	const token = filesystemsScan.begin();
	filesystemsScan.pending = true;
	try {
		const filesystems = await invoke<Filesystem[]>('list_filesystems');
		if (Array.isArray(filesystems)) filesystemsScan.set(filesystems, token);
	} catch (cause) {
		if (filesystemsScan.current(token) && filesystemsScan.result === null) filesystemsScan.error = tb(cause);
	} finally {
		if (filesystemsScan.current(token)) filesystemsScan.pending = false;
	}
}

/**
 * Forgets everything, as if the app had just started.
 *
 * These are module-level singletons, which is the whole point — they outlive the components
 * that read them. A test file imports the module once, so without this a scan stored by one
 * test would still be there for the next, and "does a revisit issue no IPC?" would pass for
 * the wrong reason. Called from `beforeEach`, and by "Try again" on a screen that could not be
 * drawn (Phase 70), which would otherwise be handed the same data.
 */
export function resetScanStores() {
	for (const store of [
		portsScan,
		startupScan,
		updatesScan,
		cleanupScan,
		devCacheScan,
		leftoversScan,
		largeFilesScan,
		snapScan,
		flatpakScan,
		brewCleanupScan,
		installedAppsScan,
		brewAppsScan,
		unreadAppsScan,
		dockerStatus,
		dockerListing,
		dockerReclaimable,
		filesystemsScan
	]) {
		store.clear();
	}
	startupAvailability.reset();
	updatesAvailability.reset();
	packageManagers.reset();
	distro.reset();
}
