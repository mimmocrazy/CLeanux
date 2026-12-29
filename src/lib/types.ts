/** Types mirroring what the Rust backend sends over the Tauri bridge. */

export type PackageOrigin =
	| { kind: 'deb' }
	| { kind: 'snap'; name: string }
	| { kind: 'flatpak'; app_id: string }
	| { kind: 'user' }
	| { kind: 'unknown' };

export type GroupSignal =
	| 'cgroup_app'
	| 'cgroup_snap'
	| 'cgroup_flatpak'
	| 'exe_path'
	| 'exe_directory'
	| 'ancestry'
	| 'fallback';

export interface GroupedProcess {
	pid: number;
	ppid: number;
	label: string;
	uid: number;
	start_time: number;
	memory_kilobytes: number;
	/** False when this figure is RSS, which over-counts shared memory. */
	memory_exact: boolean;
	exe: string | null;
	/** Null until a second sample exists — never faked as zero. */
	cpu_percent: number | null;
	/** Threads in this process. Null when its `stat` line could not be read that far. */
	threads: number | null;
}

export interface AppGroup {
	key: string;
	name: string;
	icon: string | null;
	/** The icon inlined as a data: URI, or null when none could be resolved. */
	icon_data_uri: string | null;
	origin: PackageOrigin;
	signal: GroupSignal;
	processes: GroupedProcess[];
	memory_kilobytes: number;
	memory_exact: boolean;
	is_system: boolean;
	/** Null until a second sample exists. */
	cpu_percent: number | null;
	/** Clock ticks since boot when the oldest process in the group started. */
	started_ticks: number;
	/**
	 * Threads across the whole application, or null when not one member could be counted.
	 *
	 * A member whose count is missing is left out of the sum rather than added as zero, so this
	 * can undercount — visibly, next to the process count — but never invents a total.
	 */
	threads: number | null;
}

export interface SystemSummary {
	memory_total_kilobytes: number;
	memory_available_kilobytes: number;
	swap_total_kilobytes: number;
	swap_used_kilobytes: number;
	/** Page cache and slab, reclaimable on demand. */
	memory_cached_kilobytes: number;
	/** Genuinely untouched memory — almost always small; see `memory_available_kilobytes`. */
	memory_free_kilobytes: number;
	load_average: [number, number, number];
	core_count: number;
	/**
	 * Every thread on the system, from `/proc/loadavg`'s fourth field — the kernel's own live
	 * count, not a sum this app reconstructs. `null` when that field is missing or unparsable,
	 * same non-fabrication rule as everything else optional on this struct.
	 */
	nr_threads: number | null;
}

/** Which column the list is sorted by. */
export type SortColumn = 'name' | 'cpu' | 'memory' | 'started';

export interface Preferences {
	/** Seconds between automatic refreshes; 0 means manual only. */
	refresh_seconds: number;
	sort_column: SortColumn;
	sort_descending: boolean;
	show_system: boolean;
	/** Per-application correction to `is_system`, keyed by `AppGroup.key`. */
	system_overrides: Record<string, boolean>;
	onboarding_completed: boolean;
	/** Interface zoom, as the webview's own zoom factor. Clamped by the backend on read and write. */
	ui_scale: number;
	/**
	 * Milliseconds between Home dashboard vitals polls; `0` means paused. Clamped by the
	 * backend on read and write, so a value that arrives here is one the timer can run at.
	 */
	vitals_poll_ms: number;
	/**
	 * The size, in bytes, a file must reach before the "Large & Old Files" section reports it.
	 * Clamped by the backend on read and write, between 50 MB and 10 GB.
	 */
	big_files_min_size_bytes: number;
	/**
	 * The window's width in logical pixels, as the user last left it. Written by the Rust side
	 * on close, never from here — but carried through every `save_preferences` call so a write
	 * from the frontend cannot reset it. Clamped by the backend on read and write.
	 */
	window_width: number;
	/** The window's height in logical pixels. See `window_width`. */
	window_height: number;
	/** Whether the window was maximised on close. See `window_width`. */
	window_maximized: boolean;
}

export interface ProcessListing {
	groups: AppGroup[];
	current_uid: number;
	has_inexact_memory: boolean;
	/** False on the first listing after start-up, when no CPU figures exist yet. */
	has_cpu_baseline: boolean;
	boot_time_epoch: number;
	ticks_per_second: number;
	system: SystemSummary | null;
}

/** One deletable thing: a top-level cache directory, a trashed item, or a cached package. */
export interface CleanupItem {
	/** What the UI shows: a directory/file name, never a full path. */
	name: string;
	/** The exact path that would be deleted. Nothing broader than this is ever removed. */
	path: string;
	size_bytes: number;
	/** Trash only: where the item was moved from before it was trashed. */
	original_path: string | null;
	/** Trash only: when it was trashed, exactly as recorded in its `.trashinfo`. */
	deleted_at: string | null;
}

/** Only package manager caches need authentication: cache, Trash, dev caches, leftover app data and large files
 * are all already owned by the user. */
export type CleanupCategory =
	| 'cache'
	| 'trash'
	| 'apt_archives'
	| 'dev_cache'
	| 'leftover_app_data'
	| 'large_files'
	| 'dnf_cache'
	| 'pacman_cache';

export interface CleanupReport {
	cache: CleanupItem[];
	trash: CleanupItem[];
	apt_archives: CleanupItem[];
	/** Optional, like `apt_error` etc. elsewhere: dozens of pre-Phase-47 test fixtures build a
	 *  `CleanupReport` literal without it, and the backend always sends it regardless
	 *  (`#[serde(default)]` is not even needed there, since it isn't `Option` on the Rust
	 *  side — this optionality exists only for the TypeScript fixtures). */
	dnf_cache?: CleanupItem[];
	pacman_cache?: CleanupItem[];
}

/** Which developer ecosystem a {@link DevCacheItem} belongs to. */
export type DevEcosystem = 'rust' | 'node' | 'python';

/** Whether an item is one project's own build/cache directory, or an ecosystem-wide cache
 * shared by every project (`~/.cargo/registry`, `~/.npm/_cacache`, `~/.cache/pip`). */
export type DevCacheScope = 'project' | 'global';

/** One deletable Node/Rust/Python build or cache directory, found by Phase 25A's scanner. */
export interface DevCacheItem {
	ecosystem: DevEcosystem;
	scope: DevCacheScope;
	/** Path relative to `$HOME`, `~/`-prefixed — never just the last path component, since two
	 * different old projects can both have a directory literally named `node_modules`. */
	name: string;
	/** The exact path that would be deleted. Nothing broader than this is ever removed. */
	path: string;
	size_bytes: number;
	/** The directory's own modification time, seconds since the Unix epoch. `null` when the
	 * platform could not report one. */
	modified_unix: number | null;
}

/** Everything `scan_dev_caches` found, grouped by ecosystem — one card per field. */
export interface DevCacheReport {
	rust: DevCacheItem[];
	node: DevCacheItem[];
	python: DevCacheItem[];
}

/** Which uninstall left a {@link LeftoverItem} behind. */
export type LeftoverSource = 'snap' | 'flatpak';

/** One per-app home directory whose Snap or Flatpak app is no longer installed, found by
 * Phase 25B's scanner — `~/snap/<name>` or `~/.var/app/<app-id>`. */
export interface LeftoverItem {
	source: LeftoverSource;
	/** The identifier checked against the installed set: a snap name, or a flatpak app ID. Also
	 * the directory's own name. */
	name: string;
	/** The exact path that would be deleted. Nothing broader than this is ever removed. */
	path: string;
	size_bytes: number;
	/** The directory's own modification time, seconds since the Unix epoch. `null` when the
	 * platform could not report one. */
	modified_unix: number | null;
}

/** Everything `scan_leftover_app_data` found, grouped by source — one card per field. */
export interface LeftoverReport {
	snap: LeftoverItem[];
	flatpak: LeftoverItem[];
	/** Sources that could not say what is installed. None of their folders is listed. */
	unread?: UnreadSource[];
}

/** A source that is on this system and did not answer, and why. */
export interface UnreadSource {
	source: LeftoverSource;
	reason: string;
}

/** Which of the six user-content folders a {@link LargeFileItem} was found under. */
export type LargeFileFolder = 'download' | 'documents' | 'music' | 'pictures' | 'videos' | 'desktop';

/** One large file found by Phase 25C's scanner, under Downloads, Documents, Music, Pictures,
 * Videos or Desktop. Unlike {@link DevCacheItem}/{@link LeftoverItem}, nothing here is ever
 * classified Safe — these are the user's own files, reviewed by size and age, never checked
 * against an installed-package list. */
export interface LargeFileItem {
	folder: LargeFileFolder;
	/** Path relative to `$HOME`, `~/`-prefixed. */
	name: string;
	/** The exact path that would be deleted. Nothing broader than this is ever removed. */
	path: string;
	size_bytes: number;
	/** The file's own modification time, seconds since the Unix epoch. `null` when the platform
	 * could not report one. */
	modified_unix: number | null;
}

/** `scan_large_files` returns this directly — a flat, already-sorted-largest-first list, not a
 * report grouped by folder. Unlike Dev Caches/Leftover App Data, folder is not a meaningful
 * grouping dimension here: "privilege the largest files" means one list, not six small ones. */
export type LargeFileList = LargeFileItem[];

/** What has happened to a configuration file since dpkg installed it. */
export type ConffileState =
	/** Still byte-for-byte what the package shipped. Nothing of the user's is in it. */
	| 'unmodified'
	/** The user edited it. Purging destroys their version — the one irreplaceable case. */
	| 'locally_modified'
	/** The user already deleted it. Nothing left to remove. */
	| 'already_deleted'
	/** It exists but could not be read, so no honest comparison is possible. */
	| 'unreadable';

/** One configuration file dpkg is still tracking for a removed package. */
export interface Conffile {
	path: string;
	state: ConffileState;
	/** Zero when the file is no longer on disk. */
	size_bytes: number;
}

/** A package dpkg still remembers although the package itself is gone (`rc` in `dpkg -l`). */
export interface ResidualPackage {
	name: string;
	architecture: string;
	/** The unambiguous `name:architecture` form, which is what gets sent to the helper. */
	selector: string;
	/** `Config-Version`: the version whose configuration is still on disk. */
	version: string | null;
	/** The first line of the package's description. */
	summary: string;
	conffiles: Conffile[];
	/** Leftovers under `/var/lib/dpkg/info/`, including the `postrm` a purge runs as root. */
	info_files: string[];
	/** Total size of everything above that actually exists right now. */
	bytes_on_disk: number;
}

/** One snap revision installed on disk. Snapd keeps the previous one after every update. */
export interface SnapRevision {
	name: string;
	/** Decimal, or `x1`-style for a sideloaded snap. */
	revision: string;
	/** The unambiguous `name:revision` form, which is what gets sent to the helper. */
	selector: string;
	version: string;
	channel: string;
	/** What snapd reports the revision occupies. */
	size_bytes: number;
	/** True for the revision currently in use — never offered for removal. */
	is_active: boolean;
}

export interface SnapReport {
	revisions: SnapRevision[];
	total_bytes: number;
}

/** Which Flatpak installation a ref lives in. Only `system` needs authentication. */
export type FlatpakInstallation = 'user' | 'system';

/** A Flatpak runtime no installed application still depends on. */
export interface UnusedRef {
	id: string;
	branch: string;
	installation: FlatpakInstallation;
	/** Null when no size was found — a blank, never an invented number. */
	size_bytes: number | null;
}

export interface FlatpakReport {
	user: UnusedRef[];
	system: UnusedRef[];
}

/** Which package managers this machine has. None is guaranteed to exist. */
export interface ManagerAvailability {
	flatpak: boolean;
	snap: boolean;
	/** Phase 46 gave this a real listing scan; Phase 47 gave it real privileged uninstall. */
	dnf: boolean;
	/** Phase 48 gives this a real listing scan (Phase 49 will add privileged actions). */
	pacman: boolean;
	/** Added in Phase 46: apt/dpkg was assumed present unconditionally until a second
	 *  installed-apps backend (dnf) existed to make that assumption visible. */
	dpkg: boolean;
	/** Silverblue or Bluefin: the system is one image, and dnf does not manage it. */
	system_image?: boolean;
	brew?: boolean;
}

// ---------------------------------------------------------------------------------------
// Phase 45 — OS/distro detection.
// ---------------------------------------------------------------------------------------

/**
 * Which Linux distribution family this machine belongs to, mirroring `cleanux_distro::Distro`'s
 * adjacently-tagged serialisation (`#[serde(tag = "family", content = "raw")]`).
 *
 * A hint for coarse IA decisions only (which manager-specific UI mounts, the Configs tab's
 * "coming soon" gating) — never the sole authority on whether a privileged action is safe to
 * offer, which stays {@link ManagerAvailability}'s job.
 */
export type Distro =
	| { family: 'Debian' }
	| { family: 'Fedora' }
	| { family: 'Arch' }
	| { family: 'OpenSuse' }
	| { family: 'Unknown'; raw: string };

// ---------------------------------------------------------------------------------------
// Phase 33 — the unified application uninstaller.
// ---------------------------------------------------------------------------------------

export type AppSource = 'apt' | 'snap' | 'flatpak' | 'dnf' | 'pacman' | 'brew';

/** One application the unified uninstaller offers, from whichever source it came from. */
export interface InstalledApp {
	/** `${source}:${identifier}` (flatpak: `${source}:${installation}:${identifier}`) —
	 *  stable across a re-scan, safe as a list key. */
	id: string;
	name: string;
	source: AppSource;
	/** What the underlying tool takes to act on this app: an apt/rpm/pacman package name, a
	 *  snap name, or a Flatpak app id. */
	identifier: string;
	/** apt and pacman only — dnf's required rpm queryformat has no `%{ARCH}` field, but
	 *  pacman's `desc` format carries a real `%ARCH%`. */
	architecture: string | null;
	version: string | null;
	size_bytes: number | null;
	icon_data_uri: string | null;
	/** flatpak only. */
	installation: FlatpakInstallation | null;
	/** apt and pacman only, informational — never a filter: a GUI app pulled in transitively
	 *  by a metapackage is still a real, visible app. dnf's rpm queryformat has no equivalent
	 *  signal, but pacman's `%REASON%` field does. */
	manually_installed: boolean | null;
	/** apt only, when this app's package also backs other `.desktop` entries. Empty
	 *  otherwise. */
	shares_package_with: string[];
	/** Homebrew only. */
	brew?: BrewDetails | null;
}

/** Homebrew's two sorts of package: a command-line program, or an application or font. */
export type BrewKind = 'formula' | 'cask';

/** What Homebrew says about one of its packages, beyond what every source has. */
export interface BrewDetails {
	kind: BrewKind;
	description: string | null;
	/** Every installed version. Uninstalling removes them all. */
	versions: string[];
	/** Installed packages that would stop working without this one. */
	needed_by: string[];
	pinned: boolean;
	/** CLeanux itself: brew has to ask for a password to remove it, and can only in a terminal. */
	own: boolean;
}

export interface BrewUpdate {
	kind: BrewKind;
	name: string;
	installed_versions: string[];
	new_version: string;
	/** Kept at its version on purpose: brew leaves it alone. */
	pinned: boolean;
}

/** What upgrading some Homebrew packages comes to, by brew's own dry run. */
export interface UpgradePlan {
	kind: BrewKind;
	requested: string[];
	changes: { name: string; from: string | null; to: string; download_bytes: number | null }[];
	/** Those with no ready-made build for this machine. */
	from_source: string[];
}

export interface BrewCleanupItem {
	kind: 'oldVersion' | 'download' | 'log' | 'brokenLink' | 'emptyFolder' | 'other';
	path: string;
	/** Set when only some old files inside `path` go. */
	files_inside: number | null;
	size_bytes: number | null;
}

export interface BrewCleanup {
	items: BrewCleanupItem[];
}

export interface BrewCleanupReport {
	freed_bytes: number;
	/** What was shown and is still there. */
	left: string[];
	problem: string | null;
}

/** Everything one apt or dnf uninstall would remove, from `preview_uninstall`. */
export interface RemovalPlan {
	/** Every package that would go, the requested one included. Sent back as it is on confirm:
	 *  the helper refuses if the system's own plan is no longer this list. */
	packages: string[];
	/** Why CLeanux will not do this at all, when it will not. */
	blocked: string | null;
}

/** Where the check behind the uninstall confirmation has got to. */
export type RemovalCheck =
	| { status: 'checking' }
	| { status: 'failed'; reason: string }
	| { status: 'ready'; plan: RemovalPlan };

// ---------------------------------------------------------------------------------------
// Phase 5 — what runs at login and at boot.
// ---------------------------------------------------------------------------------------

/** Which systemd manager a unit belongs to. Only `system` needs authentication. */
export type UnitScope = 'system' | 'user';

/**
 * What systemd reports in `UnitFileState`.
 *
 * Only `enabled` and `disabled` can be changed. The rest are carried through so the UI can
 * show *why* no switch is offered, instead of hiding the unit. `{ other: … }` is systemd's
 * spelling for a state this app has not heard of — reported verbatim rather than guessed at.
 */
export type UnitState =
	| 'enabled'
	| 'disabled'
	| 'static'
	| 'masked'
	| 'generated'
	| 'alias'
	| 'indirect'
	| { other: string };

/** One systemd unit, as much of it as the Startup tab needs. */
export interface Unit {
	id: string;
	description: string;
	scope: UnitScope;
	state: UnitState;
	/** Running right now. Independent of `state`: disabling a unit does not stop it. */
	active: boolean;
	fragment_path: string | null;
	/**
	 * Milliseconds `systemd-analyze blame` measured at the last boot. `null` means it was not
	 * measured — a blank, never a zero.
	 */
	activation_ms: number | null;
	/** Sockets, paths and timers that start this unit on demand even when it is disabled. */
	triggered_by: string[];
	/** Units declaring `Requires=` on this one, which would break without it. */
	required_by: string[];
	/** True when the helper will refuse to change it, so the UI never offers the action. */
	protected: boolean;
}

/** Where an autostart entry came from, which decides what disabling it means. */
export type AutostartSource = 'system' | 'user' | 'shadowed';

/** One `.desktop` entry that runs at login. */
export interface AutostartEntry {
	id: string;
	name: string;
	/** `Exec=` verbatim — what will actually run. */
	exec: string;
	/** `Icon=` as written: a theme icon name, or an absolute path for snaps and the like. */
	icon: string | null;
	/**
	 * The icon already resolved to an inline image by the backend, or `null`.
	 *
	 * `null` covers "no `Icon=` line" and "no installed theme has that name" alike, and the row
	 * draws a monogram for both — a generic application glyph would claim to have found
	 * something it did not.
	 */
	icon_data_uri: string | null;
	source: AutostartSource;
	/** `Hidden=true`: the spec's "pretend this file does not exist". */
	hidden: boolean;
	/** `NoDisplay=true`. Not the same as hidden: it still runs, it just has no UI. */
	no_display: boolean;
	only_show_in: string[];
	not_show_in: string[];
}

export interface StartupReport {
	autostart: AutostartEntry[];
	/** Set when reading autostart entries failed — a permissions error, a broken `.desktop`
	 *  directory. An empty `autostart` with this `undefined`/`null` means the scan ran and
	 *  genuinely found nothing; checked even then, since a failed scan and a machine with no
	 *  login items both yield `[]`. */
	autostart_error?: string | null;
	user_units: Unit[];
	/** Same distinction as {@link autostart_error}, for `systemctl --user list-unit-files`. */
	user_units_error?: string | null;
	system_units: Unit[];
	/** Same distinction as {@link autostart_error}, for `systemctl list-unit-files`. */
	system_units_error?: string | null;
	/** `XDG_CURRENT_DESKTOP`, empty when unset. */
	desktop: string;
}

/** What the confirmation dialog is being asked to approve. */
export interface StartupChange {
	kind: 'autostart' | 'user_unit' | 'system_unit';
	/** The `.desktop` basename or the unit name — whatever the backend is given. */
	id: string;
	/** Human-readable name, when it differs from the id. */
	label: string;
	/** True to make it start again, false to stop it starting. */
	enable: boolean;
	/** Sockets, paths or timers that would still activate it on demand. */
	triggeredBy: string[];
	/** Units that declare `Requires=` on it. */
	requiredBy: string[];
	/** Whether it is running at this moment, so the dialog can say it will keep running. */
	active: boolean;
}

// ---------------------------------------------------------------------------------------
// Phase 6 — what is out of date, across three package managers.
// ---------------------------------------------------------------------------------------

/**
 * Why an available upgrade is not going to be installed.
 *
 * `ready` is the only status that means pressing the button installs this package. The other
 * two exist so the UI can say *why* something it just listed will not be touched — the
 * question a single "2 updates available" leaves the user asking, and the reason this phase
 * has three categories instead of one number.
 */
export type UpgradeStatus =
	| 'ready'
	/** Deferred by Ubuntu's phased rollout. `percent` is how far the rollout has reached. */
	| { phased: { percent: number | null } }
	/** Kept back for another reason — typically a new dependency `apt upgrade` may not add. */
	| 'held_back';

/** One package with a newer version available. */
export interface Upgrade {
	name: string;
	architecture: string;
	from_version: string;
	to_version: string;
	/** The pocket the new version comes from, e.g. `resolute-updates`. */
	origin: string;
	/** Whether that pocket is a security one. Marked, never silently reordered. */
	security: boolean;
	status: UpgradeStatus;
}

/**
 * What `apt-get -s` says it would do — apt's own answer, not a guess assembled from the
 * upgradable list. This *is* the confirmation dialog's content.
 */
export interface Simulation {
	/** `Inst` lines: every package that would be installed, dependencies included. */
	install: string[];
	/** `Remv` lines. A non-empty list here is what makes the helper refuse the whole thing. */
	remove: string[];
	phased: string[];
	held_back: string[];
	upgraded: number;
	newly_installed: number;
	to_remove: number;
	not_upgraded: number;
	/**
	 * True when apt printed a summary line at all. Without one the output was not a
	 * simulation, and showing an unparsed blob as "nothing will happen" would be a lie in the
	 * dangerous direction.
	 */
	parsed: boolean;
}

/** A snap with a newer revision waiting. */
export interface SnapUpdate {
	name: string;
	version: string;
	revision: string;
	/** snapd's own wording, e.g. `270MB` — passed through, never re-rounded. */
	size: string;
	publisher: string;
	notes: string;
}

/** snapd's own refresh schedule, which runs whether or not this app exists. */
export interface RefreshSchedule {
	timer: string | null;
	last: string | null;
	next: string | null;
}

/** A Flatpak ref with an update available. */
export interface FlatpakUpdate {
	reference: string;
	version: string;
	branch: string;
	installation: FlatpakInstallation;
}

/**
 * Facts about the machine's own update arrangements.
 *
 * On screen because the alternative is a tool that implies it is the only thing keeping the
 * system current, when on a stock Ubuntu it is not.
 */
export interface SystemContext {
	/** Seconds since the package index was last refreshed successfully. */
	index_age_seconds: number | null;
	unattended_upgrades: boolean;
	/** `/var/run/reboot-required` exists: the upgrade is not finished. */
	reboot_required: boolean;
	/** The packages that asked for the restart, named rather than counted. */
	reboot_required_by: string[];
}

export interface UpdateReport {
	apt: Upgrade[];
	apt_available: boolean;
	/** Set when apt is available but the scan itself failed — a held lock, a broken
	 *  sources.list. `null` with an empty `apt` means apt ran and found nothing to upgrade.
	 *  Optional (rather than required) only so pre-Phase-42 test fixtures typecheck without
	 *  updating every one of them — the backend always sends it, defaulted by `#[serde(default)]`
	 *  on the Rust side for the same reason. */
	apt_error?: string | null;
	snaps: SnapUpdate[];
	snap_available: boolean;
	/** Same distinction as `apt_error`, for `snap refresh --list`. */
	snap_error?: string | null;
	snap_schedule: RefreshSchedule;
	flatpaks: FlatpakUpdate[];
	flatpak_available: boolean;
	/** Same distinction as `apt_error`, for `flatpak remote-ls --updates`. */
	flatpak_error?: string | null;
	/** `dnf check-update`'s own listing, unprivileged. Optional for the same reason `apt`
	 *  etc. are: dozens of pre-Phase-47 test fixtures build an `UpdateReport` literal without
	 *  it, and the backend always sends it regardless (`#[serde(default)]` on the Rust side
	 *  covers the reverse direction). */
	dnf?: Upgrade[];
	dnf_available?: boolean;
	/** Same distinction as `apt_error`, for `dnf check-update`: set only when the scan itself
	 *  failed (exit code other than 0 or 100), never merely because `dnf_available` is true. */
	dnf_error?: string | null;
	/** `pacman -Qu`'s own listing, unprivileged, against whatever sync database is already on
	 *  disk (it can be stale until `RefreshPacmanIndex`, or the user's own `pacman -Sy`, has
	 *  run recently). Unlike `dnf`'s `from_version` (always blank), pacman's own
	 *  `<name> <old> -> <new>` row format gives a real installed version here. */
	pacman?: Upgrade[];
	pacman_available?: boolean;
	/** Same distinction as `dnf_error`: set only when the scan itself failed, never merely
	 *  because `pacman_available` is true. */
	pacman_error?: string | null;
	/** The system image, on Silverblue and Bluefin only. */
	system?: SystemImage | null;
	system_available?: boolean;
	system_error?: string | null;
	/** By the index Homebrew last downloaded. */
	brew?: BrewUpdate[];
	brew_available?: boolean;
	brew_error?: string | null;
	context: SystemContext;
}

/** A system that is one image, replaced whole at a restart. */
export interface SystemImage {
	/** `bluefin:stable`, or the branch on an older Silverblue. */
	name: string;
	/** Empty when the image states no version. */
	running: string;
	/** Downloaded already: what the next restart starts. */
	ready: string | null;
	/** Seen, not downloaded. */
	offered: string | null;
	/** The system is already working on an update. */
	busy: boolean;
	/** The machine downloads new versions by itself. */
	automatic: boolean;
}

/** What the update confirmation dialog is being asked to approve. */
export interface UpdateChange {
	kind:
		| 'apt_all'
		| 'apt_selected'
		| 'snaps'
		| 'flatpak_user'
		| 'flatpak_system'
		| 'dnf_all'
		| 'dnf_selected'
		| 'pacman_all'
		| 'system_image'
		| 'brew';
	/** The packages, snaps or refs the user picked. Empty for "everything apt/dnf/pacman will
	 *  move" — always empty for `pacman_all`, since there is no selective-upgrade path. */
	names: string[];
	/** apt's own simulation, present only for the two apt paths. dnf's and pacman's own guards
	 *  run in the helper, not previewed here — see `DnfUpdatesCard`'s doc comment. */
	simulation: Simulation | null;
	/**
	 * True when the selection contains a package Ubuntu is still rolling out. Naming a phased
	 * package installs it ahead of the rollout, and the dialog says so at that moment.
	 */
	aheadOfRollout: string[];
	/** Homebrew only: one plan per sort of package. */
	plans?: UpgradePlan[];
	/** Whether applying it raises an authentication prompt. */
	needsAuthentication: boolean;
}

// ---------------------------------------------------------------------------------------
// Phase 7 — what is listening, and what each process is doing to the disk.
// ---------------------------------------------------------------------------------------

/** Which `/proc/net` table a socket came from. */
export type Protocol = 'tcp' | 'tcp6' | 'udp' | 'udp6';

/**
 * The connection state, from the kernel's `TCP_*` codes.
 *
 * `{ unknown: … }` is a code this app has no name for. Carried through rather than dropped:
 * a row in an unfamiliar state is still a socket holding a port.
 */
export type SocketState =
	| 'established'
	| 'syn_sent'
	| 'syn_recv'
	| 'fin_wait1'
	| 'fin_wait2'
	| 'time_wait'
	| 'close'
	| 'close_wait'
	| 'last_ack'
	| 'listen'
	| 'closing'
	| { unknown: number };

/**
 * A process holding a socket open.
 *
 * `start_time` is carried so a later "free this port" cannot signal a recycled pid.
 */
export interface Holder {
	pid: number;
	comm: string;
	start_time: number;
	/**
	 * The binary this process was launched from, from `/proc/<pid>/exe`.
	 *
	 * The read fails to `null` for another user's process exactly like every other field here.
	 */
	exe: string | null;
	/**
	 * The full command line this process was launched with, argv in order.
	 *
	 * Populated only for the current user's own processes (Phase 24D) — the same
	 * `/proc/<pid>` permission boundary that already gates `exe` and socket-fd enumeration
	 * gates this too, so it is never a new access path, only one more field along an existing
	 * one. Empty for a holder the privileged helper named (`IdentifiedHolder` carries no such
	 * field): a command line can hold passwords and tokens, so naming another user's process
	 * never comes with one, and this app has never asked the helper for it.
	 */
	cmdline: string[];
}

/** One socket, as read from `/proc/net`. */
export interface Socket {
	protocol: Protocol;
	/** `ADDRESS:PORT`, already formatted by Rust's `SocketAddr`. */
	local: string;
	/** Null for a listening socket: the absence of a peer, not a peer at 0.0.0.0:0. */
	remote: string | null;
	state: SocketState;
	/**
	 * The owning user, straight from the table.
	 *
	 * This is what makes an unattributed row honest: the process cannot be named without
	 * authenticating, but the owner always can.
	 */
	uid: number;
	/**
	 * The login name for `uid`, resolved once per scan from `/etc/passwd`.
	 *
	 * Null means the account database has no entry for it, and the UI falls back to `uid N` —
	 * which is what the column showed before names existed, and never a blank.
	 */
	user: string | null;
	inode: number;
	/** Empty means nobody was *found* — usually "not permitted to look", not "nobody". */
	holders: Holder[];
	/**
	 * What this port is registered for with IANA, filled in for a **listening** socket only.
	 *
	 * A fact about a number, not about this machine — the UI must say "registered for X",
	 * never "this is X", which the port alone cannot prove.
	 */
	registered_service: string | null;
	/**
	 * A local-development convention for this port (e.g. 3000 for a Node/React dev server),
	 * filled in for a **listening** socket only, and only when `registered_service` is `null`
	 * for the same port — the two are never both set. This is a guess about a habit, not a
	 * registry entry: the UI must say "commonly used for X", never "registered for X" and
	 * never "this is X".
	 */
	dev_service: string | null;
}

export interface ScanSummary {
	total: number;
	listening: number;
	/** Sockets no process could be found for. Always on screen, never quietly omitted. */
	unattributed: number;
	/** Of those, the ones an Identify could actually name. */
	unattributed_other_user: number;
}

export interface SocketScan {
	sockets: Socket[];
	summary: ScanSummary;
	current_uid: number;
	/** Exactly what an Identify would ask about — derived by the backend, not the UI. */
	unattributed_inodes: number[];
	/** Tables that could not be read; `/proc/net/tcp6` is genuinely absent without IPv6. */
	tables_unavailable: string[];
}

/** One process the helper named, for one socket. */
export interface IdentifiedHolder {
	inode: number;
	pid: number;
	comm: string;
	start_time: number;
}

export interface Identification {
	/** How many were asked about, so the UI can say "named 12 of 17". */
	requested: number;
	holders: IdentifiedHolder[];
	/** Whether the helper's walk stopped early against a safety limit; `holders` may be incomplete. */
	truncated: boolean;
}

/**
 * Bytes per second over the interval they were measured across.
 *
 * The interval travels with the numbers because a rate with no window is not a rate.
 */
export interface IoRate {
	read_bytes_per_second: number;
	write_bytes_per_second: number;
	interval_seconds: number;
}

/**
 * Per-process disk I/O and open descriptors.
 *
 * A pid missing from `io` or `fds` has no honest figure — denied by the kernel, or seen only
 * once so far. It is never sent as zero, and must never be rendered as one.
 */
export interface ProcessMetrics {
	io: Record<number, IoRate>;
	fds: Record<number, number>;
	/** False on the first call, when no rate can exist yet. */
	has_io_baseline: boolean;
	processes_total: number;
	/** How many of those `/proc/<pid>/io` could actually be read for. */
	processes_measured: number;
}

/** What the "free this port" dialog is being asked to approve. */
export interface PortRelease {
	socket: Socket;
	holder: Holder;
}

/** The confirmation dialog and the command dispatcher share the same review criteria. */
export function aptPreviewIssue(change: UpdateChange) {
	if (change.kind !== 'apt_all' && change.kind !== 'apt_selected') return null;
	const plan = change.simulation;
	if (!plan) return 'missing';
	if (!plan.parsed) return 'unreadable';
	if (plan.remove.length || plan.to_remove > 0) return 'removal';
	if (plan.install.length !== plan.upgraded + plan.newly_installed) return 'incomplete';
	return plan.install.length ? null : 'empty';
}

/** Whether the status is `ready`, whatever shape it arrived in. */
export function isReady(status: UpgradeStatus): boolean {
	return status === 'ready';
}

/** The rollout percentage, or null when the package is not phased. */
export function phasedPercent(status: UpgradeStatus): number | null {
	return typeof status === 'object' && 'phased' in status ? status.phased.percent : null;
}

/** Whether the package is phased, including when apt gave no percentage. */
export function isPhased(status: UpgradeStatus): boolean {
	return typeof status === 'object' && 'phased' in status;
}

/** What one entry of a disk scan is. `mount_point` is a directory on another filesystem. */
export type DiskEntryKind = 'directory' | 'file' | 'symlink' | 'mount_point';

/**
 * One entry as the viewer shows it — no children: the child list is fetched a level at a time
 * from the tree the backend already walked, so drilling down never re-reads the disk and never
 * ships a whole home directory through the IPC bridge.
 */
export interface DiskEntry {
	name: string;
	path: string;
	kind: DiskEntryKind;
	/** What the filesystem actually gave this entry — the number that changes when you delete. */
	disk_bytes: number;
	/** What the file claims. Differs from `disk_bytes` on sparse and very small files. */
	apparent_bytes: number;
	entry_count: number;
	/** The scan could not enter this directory, so its contents are unknown — not zero. */
	unreadable: boolean;
	hard_linked: boolean;
	/** Its bytes were not added to the total: a second hard link, or another filesystem. */
	excluded_from_total: boolean;
	child_count: number;
	/** Why it cannot be deleted from here (`Locked` in `disk.rs`); nothing when it can. */
	locked?: DiskLock | null;
}

/** Outside the home folder, or another drive (a folder holding one included). */
export type DiskLock = 'outside_home' | 'other_filesystem';

/** One level of the tree, with the trail back to the root for the breadcrumb. */
export interface DiskLevel {
	entry: DiskEntry;
	/** The biggest children, at most the requested limit (Phase 61D.1). */
	children: DiskEntry[];
	/** The children past the limit, summed. Optional only for payloads that predate the cap. */
	hidden?: DiskHidden;
	breadcrumb: DiskEntry[];
}

/** What a capped level did not list: a count and its sizes (`HiddenChildren` in `disk.rs`). */
export interface DiskHidden {
	count: number;
	disk_bytes: number;
	apparent_bytes: number;
}

/** Everything about a walk that is not a size: what it skipped and could not read. */
export interface DiskScanSummary {
	root: string;
	disk_bytes: number;
	apparent_bytes: number;
	entries_seen: number;
	unreadable_count: number;
	unreadable_examples: string[];
	hard_links_deduplicated: number;
	crossed_mounts_skipped: string[];
	cancelled: boolean;
}

export interface DiskScan {
	summary: DiskScanSummary;
	level: DiskLevel;
	/** False when the scan was cancelled: a partial total must not be deleted from. */
	complete: boolean;
}

/** How full one filesystem is, when it could be measured. */
export interface FilesystemCapacity {
	total_bytes: number;
	available_bytes: number;
	used_bytes: number;
}

/** One mounted filesystem, with how full it is — when that could be established. */
export interface Filesystem {
	mount_point: string;
	source: string;
	fs_type: string;
	/**
	 * `null` when `statvfs` failed or did not answer inside the backend's budget — an
	 * unreachable network share, a stalled FUSE daemon, a disk that has spun down. The mount is
	 * real and is still listed; what is unknown is how big it is. Phase 20 replaced the old
	 * behaviour, which dropped such a mount from the list entirely and so hid a real disk.
	 */
	capacity: FilesystemCapacity | null;
	/**
	 * `"NVMe SSD"` / `"SSD"` / `"HDD"` / `"Disk"` — the backend's own classification of what kind
	 * of medium this mount sits on, from `/sys/block/*​/queue/rotational`. `"Disk"` is the
	 * honest fallback when the sysfs read fails or the device name does not parse (a VM's
	 * virtual disk, a name this backend has not seen before) — never a guess dressed as SSD/HDD.
	 */
	medium_label: string;
}

/* ------------------------------------------------------------------------------------------ */
/* Phase 9 — Docker                                                                            */
/* ------------------------------------------------------------------------------------------ */

/** Why the Docker tab can or cannot show anything. */
export type DockerAvailability =
	| 'ready'
	| 'not_installed'
	| 'permission_denied'
	| 'not_running'
	| 'error';

export interface DockerStatus {
	availability: DockerAvailability;
	socket: string | null;
	api_version: string | null;
	/** False when the daemon predates the fields the stats arithmetic needs. */
	supported: boolean;
	message: string | null;
	/** Shown as text to copy. The app never runs it — that would be granting root on a click. */
	fix_command: string | null;
}

/**
 * A container's state.
 *
 * The object form is a state this build has not heard of, kept by name rather than folded into
 * "other" so a future daemon adding one cannot make a container vanish from the list.
 */
export type ContainerState =
	| 'created'
	| 'running'
	| 'paused'
	| 'restarting'
	| 'removing'
	| 'exited'
	| 'dead'
	| { unknown: string };

export interface PortBinding {
	container_port: number;
	host_ip: string | null;
	/** `null` when the port is exposed by the image but not published to the host. */
	host_port: number | null;
	protocol: string;
}

export interface Container {
	id: string;
	name: string;
	image: string;
	state: ContainerState;
	/** The daemon's own summary — "Up 2 hours", "Exited (137) 3 days ago" — passed through. */
	status: string;
	ports: PortBinding[];
	project: string | null;
	service: string | null;
	created_epoch: number;
}

/** Containers that belong together; `project` is `null` for those started outside Compose. */
export interface Stack {
	project: string | null;
	containers: Container[];
}

export interface ContainerListing {
	stacks: Stack[];
	/** Entries the parser could not read. Shown, so a shorter list is never silently shorter. */
	unreadable: number;
}

/** Why a sample carries no CPU figure. */
export type Unmeasured = 'no_baseline' | 'counter_stalled' | 'not_running' | 'missing';

export interface StatsSample {
	/** Percent of one core × cores, exactly as `docker stats` reports it. */
	cpu_percent: number | null;
	/** Present precisely when `cpu_percent` is null. */
	cpu_unmeasured: Unmeasured | null;
	/** Working-set memory: usage minus the page cache the kernel would drop. */
	memory_bytes: number | null;
	memory_limit_bytes: number | null;
	/** True when that "limit" is really just the size of the machine. */
	memory_limit_is_host: boolean;
	memory_percent: number | null;
	online_cpus: number | null;
}

/** A `docker://stats` event: one sample, addressed to one container. */
export interface StatsEvent extends StatsSample {
	id: string;
}

/**
 * One environment variable of a container.
 *
 * `value` is `null` precisely when it was withheld — there is no field anywhere that holds a
 * masked *string*, because a field that sometimes carries the real value and sometimes carries
 * asterisks is one careless render away from showing the wrong one. A masked value is not in
 * this object at all; seeing it costs a deliberate second request.
 */
export interface EnvVar {
	key: string;
	value: string | null;
	masked: boolean;
	/** Characters in the withheld value. Present only when masked. */
	value_length: number | null;
}

export interface EnvironmentReport {
	variables: EnvVar[];
	masked: number;
	/** Whether the masking was decided by a guess at the name. The panel says so out loud. */
	guessed: boolean;
}

/** What a stack-wide action would touch, as the confirmation dialog lists it. */
export interface StackMembers {
	project: string | null;
	names: string[];
	/** How many of them the action would actually change; the rest are already in that state. */
	affected: number;
}

export type StackAction = 'start' | 'stop' | 'restart';

export type LogStreamName = 'stdout' | 'stderr' | 'stdin';

/** A `docker://log` event. */
export interface LogEvent {
	id: string;
	stream: LogStreamName;
	text: string;
}

/** A `docker://stream-ended` event, with the daemon's reason when it ended the stream. */
export interface StreamEnded {
	id: string;
	kind: string;
	error: string | null;
}

export interface DanglingVolume {
	name: string;
	driver: string;
	mountpoint: string;
	/** `null` when the daemon did not compute it — which is not the same as empty. */
	size_bytes: number | null;
}

export interface UnusedImage {
	id: string;
	tags: string[];
	size_bytes: number;
	shared_bytes: number;
	/** What deleting it actually frees: the layers no other image is using. */
	exclusive_bytes: number;
	dangling: boolean;
	created_epoch: number;
}

export interface BuildCacheEntry {
	id: string;
	description: string;
	size_bytes: number;
	in_use: boolean;
	shared: boolean;
	last_used_epoch: number | null;
}

export interface BuildCache {
	entries: BuildCacheEntry[];
	reclaimable_bytes: number;
	in_use_bytes: number;
}

export interface Reclaimable {
	volumes: DanglingVolume[];
	images: UnusedImage[];
	build_cache: BuildCache;
	/** How many items the daemon reported no size for. Counted, never rendered as zero. */
	sizes_unknown: number;
}


/**
 * Bytes per second summed across every network interface, over the interval they were
 * measured across — same reasoning as `IoRate`.
 */
export interface NetRate {
	down_bytes_per_second: number;
	up_bytes_per_second: number;
	interval_seconds: number;
}

/** Bytes per second summed across every whole disk, over the interval they were measured across. */
export interface DiskRate {
	read_bytes_per_second: number;
	write_bytes_per_second: number;
	interval_seconds: number;
}

/** The system-wide process count, and whichever single process is using the most memory. */
export interface TaskSummary {
	process_count: number;
	/** `null` when no process on the system could be measured at all — never a fabricated one. */
	top_by_memory: TopProcess | null;
}

export interface TopProcess {
	name: string;
	memory_kilobytes: number;
}

/** How `classify_iface` read a network interface — Wi-Fi, plain Ethernet, or neither. */
export type IfaceKindWire = 'wifi' | 'ethernet' | 'other';

/** The interface a poll's summed [`NetRate`] is actually about, right now — the busiest one. */
export interface NetworkInterfaceInfo {
	name: string;
	kind: IfaceKindWire;
}

/** The CPU package's thermal zone, if one was readable. */
export interface Temperature {
	label: string;
	celsius: number;
	/**
	 * The lowest `passive`/`critical` trip point for this zone, in millidegrees Celsius — the
	 * ceiling a bar can be drawn against. `null` when the zone exposed neither, which is common
	 * on a VM's synthetic zone; the sensors card shows the figure with no bar in that case
	 * rather than invent a limit that was never measured.
	 */
	ceiling_millicelsius: number | null;
}

/**
 * One poll's worth of system-wide vitals for the Home dashboard.
 *
 * `cpu_overall_percent`, `cpu_per_core_percent`'s entries, `temperature`, `network` and
 * `disk_io` are all `null` when no honest figure exists yet — never a fabricated zero.
 */
export interface SystemVitals {
	summary: SystemSummary;
	cpu_overall_percent: number | null;
	cpu_per_core_percent: (number | null)[];
	temperature: Temperature | null;
	/**
	 * Every thermal zone that reported a number, the CPU package first — so `temperatures[0]`
	 * is the zone `temperature` names. Empty on a machine with no thermal driver, which is a
	 * blank the card draws rather than a zero it invents.
	 */
	temperatures: Temperature[];
	network: NetRate | null;
	disk_io: DiskRate | null;
	/**
	 * `null` when neither `cpufreq` sysfs nor `/proc/cpuinfo` yielded a usable reading — some
	 * virtualized environments expose neither.
	 */
	cpu_frequency_ghz: number | null;
	/** The first line of `/proc/cpuinfo`'s `model name` field. `null` on a machine that exposes
	 *  none — some virtualized environments don't. */
	cpu_model_name: string | null;
	task_summary: TaskSummary;
	/** `null` when `/proc/net/dev` names no interface beyond loopback — never fabricated. */
	network_interface: NetworkInterfaceInfo | null;
	/** False on the first poll, when none of the rates above can exist yet. */
	has_baseline: boolean;
}

export type TabId =
	| 'home'
	| 'applications'
	| 'cleaner'
	| 'disk'
	| 'updates'
	| 'ports'
	| 'docker'
	| 'settings';
