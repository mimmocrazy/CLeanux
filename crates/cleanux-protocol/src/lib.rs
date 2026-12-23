//! The contract between the CLeanux app (unprivileged) and the privileged helper.
//!
//! # Security principle
//!
//! The app **never executes commands**. It builds a typed [`Request`], serialises it to
//! JSON and hands it to the helper over stdin via `pkexec`. The helper matches on a closed
//! enum: there is no "run this command" variant, so arbitrary shell execution is ruled out
//! *by construction* rather than by a check somebody might forget to write.
//!
//! One helper invocation = one action. No state persists between invocations.
//!
//! Later project phases extend the [`Action`] enum and the polkit policy — **not** this
//! architecture.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// The polkit action id declared in `packaging/polkit/org.cleanux.helper.policy`.
pub const POLKIT_ACTION_ID: &str = "org.cleanux.helper.execute";

/// Where apt keeps downloaded `.deb`/`.udeb` files. The only Phase 2 cleanup category that
/// needs the privileged helper — the user's own cache and Trash are deleted directly by the
/// unprivileged app, the same way it already terminates its own processes without going
/// through the helper.
pub const APT_ARCHIVES_ROOT: &str = "/var/cache/apt/archives";

/// Ceiling on paths named in one apt-archive deletion request.
///
/// The archives directory holds at most a few hundred `.deb` files in practice, and the UI
/// lets a user review exactly what they ticked. A bound means one request cannot force the
/// helper to canonicalise and stat an attacker-chosen number of paths, the same reasoning
/// behind [`MAX_PURGE_PACKAGES`], [`MAX_SNAP_REVISIONS`], [`MAX_UPGRADE_PACKAGES`] and
/// [`MAX_REFRESH_SNAPS`].
pub const MAX_DELETE_PATHS: usize = 256;

/// Protocol version. The helper rejects requests carrying a different one: this stops an
/// updated app from talking to a stale helper (or vice versa) and misreading its fields.
///
/// 2 (phase 63): the apt and dnf uninstalls carry `confirmed_removals`. The bump is what makes
/// a helper left over from an older install refuse the request: it would otherwise ignore the
/// new field and remove packages nobody was shown.
pub const PROTOCOL_VERSION: u32 = 2;

/// Upper bound on a request read from stdin (64 KiB).
///
/// The helper runs as root: without a limit a caller could make it allocate without end.
/// No legitimate action comes anywhere near this threshold.
pub const MAX_REQUEST_BYTES: usize = 64 * 1024;

/// Maximum length of an [`Action::Ping`] payload.
pub const MAX_ECHO_LEN: usize = 256;

/// dpkg's status database. The helper re-reads it itself before purging anything, rather
/// than trusting the app's scan.
pub const DPKG_STATUS_PATH: &str = "/var/lib/dpkg/status";

/// The dpkg binary the helper invokes to purge. A fixed absolute path, never assembled from
/// caller data and never looked up on `PATH`.
pub const DPKG_BINARY: &str = "/usr/bin/dpkg";

/// The most packages one purge request may name.
///
/// A residual-config list is a handful of entries in practice. A bound means one request
/// cannot walk the whole database, and keeps the helper's single `dpkg` invocation to a
/// size a user could actually have reviewed in the confirmation dialog.
pub const MAX_PURGE_PACKAGES: usize = 64;

/// Ceiling on the packages one uninstall may take away, the requested one included.
///
/// The user reads this list before confirming it. A removal that reaches this far is taking the
/// desktop apart, and belongs in a terminal.
pub const MAX_CONFIRMED_REMOVALS: usize = 256;

/// The longest package name the helper will accept, matching dpkg's own limit.
pub const MAX_PACKAGE_NAME_LEN: usize = 255;

/// The `snap` binary, invoked by absolute path so a poisoned `PATH` cannot redirect it.
pub const SNAP_BINARY: &str = "/usr/bin/snap";

/// The `flatpak` binary, likewise absolute.
pub const FLATPAK_BINARY: &str = "/usr/bin/flatpak";

/// Ceiling on revisions in one removal request. A machine with more disabled revisions
/// than this exists, but the user reviews them individually, so a request this large is a
/// sign of something other than a person clicking checkboxes.
pub const MAX_SNAP_REVISIONS: usize = 64;

/// Longest snap name snapd will accept. Snap names are far more constrained than dpkg's.
pub const MAX_SNAP_NAME_LEN: usize = 40;

/// Longest Flatpak application id the helper will accept.
///
/// Well past anything a real reverse-DNS id reaches; a bound so the field cannot carry a
/// payload.
pub const MAX_FLATPAK_APP_ID_LEN: usize = 255;

/// The `apt-get` binary, invoked by absolute path.
///
/// `apt-get` rather than `apt`: apt's own manual page says its interface is not stable enough
/// for scripts, and it prints progress bars and colour that would have to be parsed around.
/// `apt-get` is the interface Debian keeps stable, which is what a root process should depend
/// on.
pub const APT_GET_BINARY: &str = "/usr/bin/apt-get";

/// Ceiling on packages named in one upgrade request. A routine upgrade on a stale machine is
/// dozens of packages; a request far past that is not a person ticking checkboxes.
pub const MAX_UPGRADE_PACKAGES: usize = 128;

/// The `dnf` binary, invoked by absolute path.
pub const DNF_BINARY: &str = "/usr/bin/dnf";

/// The `rpm` binary, invoked by absolute path.
///
/// Used only for read-before-act queries (`rpm -q`) — never for install/remove, which stays
/// `dnf`'s job so dependency resolution is never bypassed.
pub const RPM_BINARY: &str = "/usr/bin/rpm";

/// dnf's package-download cache. Unlike [`APT_ARCHIVES_ROOT`], this tree is nested per
/// repository (`<root>/<repo-id>/packages/*.rpm`), not flat.
pub const DNF_CACHE_ROOT: &str = "/var/cache/dnf";

/// The `pacman` binary, invoked by absolute path. Used for the read-before-act `pacman -Q`
/// confirmation query, the transaction preview (`--print`), and the actual upgrade/uninstall
/// commands themselves — unlike rpm/dnf, pacman is a single binary with no separate
/// read-only query tool.
pub const PACMAN_BINARY: &str = "/usr/bin/pacman";

/// pacman's package-download cache. Unlike [`DNF_CACHE_ROOT`], this tree is **flat**
/// (`<root>/*.pkg.tar.zst` or `*.pkg.tar.xz`, one file per package build, no per-repo
/// nesting) — structurally closer to [`APT_ARCHIVES_ROOT`] than to dnf's cache.
pub const PACMAN_CACHE_ROOT: &str = "/var/cache/pacman/pkg";

/// Ceiling on snaps named in one refresh request. Machines hold few snaps by design.
pub const MAX_REFRESH_SNAPS: usize = 32;

/// The `systemctl` binary, invoked by absolute path.
pub const SYSTEMCTL_BINARY: &str = "/usr/bin/systemctl";

/// The kernel's own cache-eviction knob. Writing `1` here reclaims **clean page cache
/// only** — not dentries, not inodes, which is what writing `2` or `3` would additionally
/// drop. That distinction is not an implementation detail: it is the whole difference
/// between "RAM Page Cache", the capability this action's name and the dashboard card both
/// promise, and a broader eviction the card never claimed to perform. A helper that wrote
/// `3` here would be the "deceptive RAM boost" the project's own guiding principle rules out
/// by name.
pub const DROP_CACHES_PATH: &str = "/proc/sys/vm/drop_caches";

/// Longest unit name systemd will accept.
pub const MAX_UNIT_NAME_LEN: usize = 255;

/// The directories a unit file may legitimately live in.
///
/// The helper refuses to act on a unit whose `FragmentPath` is anywhere else, which rules
/// out acting on something that is not really a unit file at all.
pub const UNIT_FILE_ROOTS: &[&str] = &[
    "/etc/systemd/system/",
    "/run/systemd/system/",
    "/lib/systemd/system/",
    "/usr/lib/systemd/system/",
    "/etc/systemd/user/",
    "/usr/lib/systemd/user/",
];

/// Units the helper refuses to enable or disable, whatever the caller asks.
///
/// # Why a fixed list rather than a heuristic
///
/// Every entry here is something whose absence at the next boot costs the user their
/// network, their login screen, their audit trail, or the machine itself. A heuristic that
/// tried to infer that from the dependency graph would be wrong in both directions, and
/// being wrong in the permissive direction means an unbootable system. A list is auditable:
/// adding an exception is a diff a reviewer can see, exactly like adding an [`Action`].
///
/// This is **not** a claim that these units are dangerous to disable — a knowledgeable
/// person disables `bluetooth` or `cups` all the time, and neither is here. It is a claim
/// that they should not be disabled by clicking a row in a list. The refusal names the
/// `systemctl` command that does it, so the capability is declined, not concealed.
///
/// Matching is on the name **without** its suffix, so `dbus` covers `dbus.service` and
/// `dbus.socket` alike.
pub const PROTECTED_UNITS: &[&str] = &[
    // The bus everything talks over, and the thing that authorises this helper.
    "dbus",
    "dbus-broker",
    "polkit",
    // Core systemd. Losing any of these breaks boot, login, or the audit trail itself.
    "systemd-journald",
    "systemd-journald-audit",
    "systemd-journald-dev-log",
    "systemd-logind",
    "systemd-udevd",
    "systemd-udev-trigger",
    "systemd-oomd",
    "systemd-tmpfiles-setup",
    "systemd-remount-fs",
    "systemd-user-sessions",
    "user",
    "user@",
    "user-runtime-dir@",
    "init",
    // Networking: disable these remotely and the machine is gone.
    "NetworkManager",
    "NetworkManager-wait-online",
    "systemd-networkd",
    "systemd-resolved",
    "networking",
    "wpa_supplicant",
    "ssh",
    "sshd",
    // Getting a screen or a console back.
    "display-manager",
    "gdm",
    "gdm3",
    "sddm",
    "lightdm",
    "getty@",
    "serial-getty@",
    "console-getty",
    // Security policy and the package managers CLeanux itself depends on.
    "apparmor",
    "snapd",
    "snapd.seeded",
];

/// Whether a unit is on the protected list.
///
/// The comparison strips the type suffix and any template instance, so
/// `getty@tty1.service` matches the `getty@` entry and `dbus.socket` matches `dbus`. It is
/// deliberately generous: a false positive costs the user a GUI switch they can still use
/// `systemctl` for, and a false negative costs them a working machine.
///
/// The last dot-segment is peeled once for an ordinary unit (`dbus.socket` -> `dbus`), but
/// kept peeling while what remains still ends in `.service` or `.timer`: `validate_unit_name`
/// only checks that a name *ends with* one of those two, not that it has exactly one
/// dot-segment, so `"dbus.service.timer"` passes validation and would otherwise stop after
/// one strip at the stem `"dbus.service"` — one dot-segment short of matching the `"dbus"`
/// entry below. Real unit names (including this crate's own dotted D-Bus-activation names,
/// e.g. `dbus-org.freedesktop.resolve1.service`) never end their second-to-last segment in
/// `.service`/`.timer`, so this only ever loops on the deliberately-stacked case.
pub fn is_protected_unit(unit: &str) -> bool {
    let lower = unit.to_ascii_lowercase();
    let mut stem: &str = &lower;
    while let Some((head, _)) = stem.rsplit_once('.') {
        stem = head;
        if !stem.ends_with(".service") && !stem.ends_with(".timer") {
            break;
        }
    }
    let stem = stem.to_string();

    // `getty@tty1` and the bare template `getty@` both reduce to the same key.
    let instance_stripped = match stem.split_once('@') {
        Some((base, _)) => format!("{base}@"),
        None => stem.clone(),
    };

    PROTECTED_UNITS.iter().any(|protected| {
        protected.eq_ignore_ascii_case(&stem) || protected.eq_ignore_ascii_case(&instance_stripped)
    })
}

/// The message a protected unit is refused with.
///
/// It names the exact command that would do the job, because the point is that CLeanux
/// declines to do this by GUI switch, not that the user is forbidden from doing it. A
/// refusal that pretended the operation were impossible would be a lie about the system.
pub fn protected_unit_refusal(unit: &str) -> String {
    format!(
        "{unit} is a unit the system needs to boot, log in or reach the network, so CLeanux \
         will not change it from a list. If you really mean to, run it yourself and watch \
         what it says: sudo systemctl disable {unit}"
    )
}

/// Checks a systemd unit name before it is ever passed to `systemctl`.
///
/// The charset is what rules out injection by construction, as with the dpkg and snap
/// selectors: no space, no slash, no NUL, no `..`, and it cannot begin with `-`, so a unit
/// name can never be read by `systemctl` as a flag or a path.
///
/// The suffix requirement is doing separate work. Restricting this to `.service` and
/// `.timer` keeps the action away from mounts, swaps, devices, slices and scopes entirely —
/// unit types where "enable" means something different, or where a name maps to a device
/// node. Those are not needed for a startup manager and so are not reachable.
pub fn validate_unit_name(unit: &str) -> Result<(), String> {
    if unit.is_empty() {
        return Err("empty unit name".to_string());
    }
    if unit.len() > MAX_UNIT_NAME_LEN {
        return Err(format!(
            "unit name too long: {} characters, maximum {}",
            unit.len(),
            MAX_UNIT_NAME_LEN
        ));
    }

    if !unit.ends_with(".service") && !unit.ends_with(".timer") {
        return Err(format!(
            "{unit:?} is not a .service or .timer: CLeanux only changes those two unit types"
        ));
    }

    let first = unit.as_bytes()[0];
    if !first.is_ascii_alphanumeric() {
        // Catches a leading '-', which systemctl would read as a flag, and a leading '.' or
        // '/', where a traversal attempt would have to begin.
        return Err(format!("{unit:?} must start with a letter or a digit"));
    }

    // systemd escapes awkward characters as `\x2d`, but nothing this feature touches needs
    // it, and a backslash in a name that will be compared as a string is a way to have two
    // spellings of one unit. One spelling only. Checked before the charset below so the
    // refusal says *why* a backslash is refused rather than listing it as a stray character.
    if unit.contains('\\') {
        return Err(format!("{unit:?} must not contain a backslash"));
    }

    if let Some(bad) = unit
        .bytes()
        .find(|b| !(b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b'@' | b':')))
    {
        return Err(format!(
            "{unit:?} contains a character that is not valid in a unit name: {:?}",
            bad as char
        ));
    }
    if unit.contains("..") {
        return Err(format!("{unit:?} must not contain '..'"));
    }

    // A template with no instance: `systemctl show` rejects it outright, and enabling it
    // means nothing. Refused here so the message says why.
    let stem = unit.rsplit_once('.').map(|(name, _)| name).unwrap_or(unit);
    if stem.ends_with('@') {
        return Err(format!(
            "{unit:?} is a template with no instance: name the instance, e.g. \
             'getty@tty1.service'"
        ));
    }

    Ok(())
}

/// The `/proc/net` tables the helper re-reads to decide which inodes are live sockets.
///
/// Fixed names under a fixed directory: nothing in a request ever contributes to a path the
/// helper opens.
pub const PROC_NET_TABLES: &[&str] = &[
    "/proc/net/tcp",
    "/proc/net/tcp6",
    "/proc/net/udp",
    "/proc/net/udp6",
];

/// The most socket inodes one identify request may name.
///
/// A machine with a few hundred sockets is ordinary; one asking about more than this in a
/// single request is not a user clicking "Identify" on a list they just read. The bound also
/// puts a ceiling on how long the helper spends walking `/proc` while holding root.
pub const MAX_IDENTIFY_INODES: usize = 256;

/// Hard cap on holders `IdentifySockets` will report — and thus on how much of `/proc` one
/// request will walk before giving up, so a local process inflating its own fd/process count
/// cannot pin the root helper at 100% CPU/unbounded RAM indefinitely.
pub const MAX_SOCKET_HOLDERS: usize = 4096;

/// Byte cap on how much of one `/proc/net/*` table `IdentifySockets` will read.
///
/// A local, unprivileged process can inflate the size of these kernel tables (opening many
/// sockets), the same RESEXHAUST-001 class of concern the fd-walk bounds above already cover
/// for `/proc/<pid>/fd`. This puts the same kind of ceiling on the other read the identify
/// path does before it ever touches a wanted inode.
pub const MAX_PROC_NET_TABLE_BYTES: u64 = 4 * 1024 * 1024;

/// Per-process fd budget within that same walk, so one process with an inflated
/// `RLIMIT_NOFILE` cannot alone monopolise it.
pub const MAX_FDS_PER_PROCESS: usize = 4096;

/// Wall-clock budget for the whole `/proc` walk behind `IdentifySockets`.
pub const IDENTIFY_SOCKETS_DEADLINE: std::time::Duration = std::time::Duration::from_secs(5);

/// The lowest pid the helper will ever signal.
///
/// pid 1 is init: killing it takes the machine down. Values below 1 are worse — `kill(0)`
/// signals the caller's whole process group and `kill(-1)` signals every process the user
/// can reach. Since the helper runs as root, `kill(-1)` would mean the entire system.
pub const MIN_TERMINABLE_PID: i32 = 2;

// Helper exit codes, so the app can tell outcomes apart without parsing prose.
/// The action completed successfully.
pub const EXIT_OK: i32 = 0;
/// The action was valid but failed while running.
pub const EXIT_FAILED: i32 = 1;
/// The request was rejected before execution (malformed, wrong version, invalid arguments).
pub const EXIT_REJECTED: i32 = 2;

/// A complete request sent to the helper over stdin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Request {
    pub protocol_version: u32,
    #[serde(flatten)]
    pub action: Action,
}

impl Request {
    /// Builds a request stamped with the current protocol version.
    pub fn new(action: Action) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            action,
        }
    }
}

/// The whitelist of privileged actions.
///
/// **This enum is the whitelist.** Adding a variant is the only way to grant the helper a
/// new capability, and it is a change reviewers can see. Phase 0 ships only
/// [`Action::Ping`], deliberately harmless: it proves the channel works without doing
/// anything privileged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Action {
    /// Test action: the helper echoes the text back. No effect on the system.
    Ping { echo: String },

    /// Sends a termination signal to a process the user does not own.
    ///
    /// Processes the user *does* own are signalled directly by the app, unprivileged and
    /// without any polkit prompt. This variant exists only for the cases that genuinely
    /// need root.
    ///
    /// `start_time` is what makes this safe. Pids are recycled, and between the moment the
    /// user reads a process list and the moment they confirm, the pid they saw may already
    /// belong to something else. The helper re-reads the start time and refuses if it no
    /// longer matches, so a recycled pid can never be killed by mistake.
    TerminateProcess {
        pid: i32,
        signal: Signal,
        start_time: u64,
    },

    /// Deletes cached package files from apt's download cache — equivalent to
    /// `apt-get clean`. Never touches dpkg's database, package state, or `/etc` configs;
    /// only files already sitting in [`APT_ARCHIVES_ROOT`].
    ///
    /// `paths` come from a scan the app already did; the helper re-validates every one of
    /// them independently rather than trusting that scan, per the project's rule that the
    /// helper never trusts the caller.
    DeleteAptArchives { paths: Vec<PathBuf> },

    /// Purges packages that were removed but never purged — dpkg's
    /// `deinstall ok config-files` state, shown as `rc` by `dpkg -l`.
    ///
    /// Each entry is a `name:architecture` selector. The architecture is not decoration:
    /// on a multi-arch system two entries can share a name, and an unqualified name would
    /// leave the helper guessing which one the user reviewed.
    ///
    /// Two things make this safe, and both live in the helper rather than here. First, the
    /// name charset below is narrow enough that a selector can never become a `dpkg` flag
    /// or a path. Second — and this is the guard that matters — the helper re-reads dpkg's
    /// status database and refuses any package not *currently* in `config-files` state, so
    /// purging an installed package is impossible even if this app is wrong about what it
    /// scanned. It is the same principle as `start_time` in [`Action::TerminateProcess`]:
    /// the caller's view of the world is re-proved at the moment of acting.
    PurgePackages { selectors: Vec<String> },

    /// Uninstalls an installed apt package outright — `apt-get remove <selector>`.
    ///
    /// `selector` is a `name` or `name:architecture` string, the same shape
    /// [`Action::PurgePackages`] already uses and the same [`validate_package_selector`]
    /// already checks. Unlike [`Action::PurgePackages`], this acts on a package that is
    /// genuinely *installed*, not one already removed and awaiting purge — so the helper's
    /// guard is the mirror image of that one: it re-reads dpkg's status database and refuses
    /// unless the package is currently `install ok installed`, and refuses outright, with no
    /// override, if dpkg reports it `Essential: yes` or `Priority: required`/`important`.
    ///
    /// Plain `remove`, never `--purge` and never `autoremove`: configuration files are
    /// deliberately left behind, because [`Action::PurgePackages`] is already the tool for
    /// that, as a later, equally explicit step — not a second checkbox bundled into this one.
    ///
    /// `confirmed_removals` is every package the user was shown, the requested one included, as
    /// `apt-get -s` prints them. The helper simulates the removal again and refuses unless apt's
    /// plan is exactly this set: removing one package can take its dependents with it.
    UninstallAptPackage {
        selector: String,
        confirmed_removals: Vec<String>,
    },

    /// Removes snap revisions that are installed but no longer active — the previous
    /// version of each snap, which snapd keeps on disk indefinitely after an update.
    ///
    /// Each entry is a `name:revision` selector. The revision is not optional: `snap
    /// remove firefox` without one removes the snap entirely, along with its data. Every
    /// removal this action performs passes `--revision`, which leaves the active revision
    /// and all user data untouched.
    ///
    /// The guard is the same shape as [`Action::PurgePackages`]: the helper re-runs
    /// `snap list --all` itself and refuses the whole request unless every requested
    /// revision is currently listed as `disabled`. An active revision therefore cannot be
    /// removed through this action, whatever the caller claims to have scanned.
    RemoveSnapRevisions { revisions: Vec<String> },

    /// Removes a snap outright, along with its data — `snap remove <name>`.
    ///
    /// This is deliberately a different action from [`Action::RemoveSnapRevisions`], which
    /// only ever targets an already-disabled old revision and leaves the active one and all
    /// user data untouched. This one takes the whole snap, so `name` carries no revision —
    /// there is nothing to preserve.
    ///
    /// The helper re-checks a fresh `snap list` before acting and refuses a name that is not
    /// currently installed. It does not re-derive the snap's type (`app` vs. `base`/`kernel`/
    /// `gadget`/`os`/`snapd`) itself, to keep this root binary's dependency footprint the same
    /// as [`Action::RemoveSnapRevisions`]'s — the unprivileged app's own scan only ever offers
    /// a `type == "app"` snap for uninstall in the first place, and snapd itself refuses to
    /// remove its own `core`/kernel/gadget/os/snapd snaps outside dedicated admin flows as the
    /// backstop if that were ever bypassed or stale.
    RemoveSnap { name: String },

    /// Removes Flatpak runtimes in the **system** installation that no installed
    /// application still depends on — `flatpak uninstall --unused --system`.
    ///
    /// It carries no fields, and that is the point rather than an omission: there is no
    /// caller-supplied data, so there is nothing to inject and nothing to validate. The
    /// set of unused runtimes is decided by flatpak itself at the moment the helper runs.
    ///
    /// The trade-off that buys is worth stating plainly: because flatpak recomputes the
    /// set, what is removed is not guaranteed to be byte-for-byte what the user previewed
    /// a moment earlier. Accountability comes from the helper enumerating and auditing
    /// every ref *before* removing it, so the journal records what actually went.
    ///
    /// The **user** installation is not here on purpose. `~/.local/share/flatpak` belongs
    /// to the user, so the app cleans it directly, unprivileged, without a polkit prompt.
    CleanSystemFlatpak,

    /// Uninstalls one application from the **system** Flatpak installation —
    /// `flatpak uninstall --system <app_id>`.
    ///
    /// The **user** installation is not here, for the same reason [`Action::CleanSystemFlatpak`]
    /// omits it: `~/.local/share/flatpak` belongs to the user, so the app uninstalls from it
    /// directly, unprivileged, without a polkit prompt. This variant exists only for the
    /// root-owned `/var/lib/flatpak` case.
    ///
    /// The helper re-checks a fresh listing of the system installation before acting and
    /// refuses an `app_id` that is not currently installed there, rather than trusting the
    /// app's scan.
    UninstallSystemFlatpak { app_id: String },

    /// Refreshes the package index — `apt-get update`.
    ///
    /// It carries no fields, and installs nothing. What it does do is reach the network as
    /// root, which is why it is a separate variant from the ones that install: a reviewer
    /// reading this enum can see exactly which capability each line grants.
    RefreshAptIndex,

    /// Upgrades every package apt is willing to upgrade — `apt-get upgrade`.
    ///
    /// `upgrade`, never `dist-upgrade` or `full-upgrade`. The difference is the whole reason
    /// this variant is safe to offer: `upgrade` will not remove a package to satisfy a
    /// dependency, it leaves such packages held back instead. A GUI button that deletes
    /// software in order to install software is exactly what this project refuses to build.
    ///
    /// The helper does not take even that on trust. Before executing it runs the same command
    /// with `-s` and refuses the whole transaction if apt says anything would be removed.
    UpgradeAllPackages,

    /// Upgrades only the packages named — `apt-get install --only-upgrade <names>`.
    ///
    /// `--only-upgrade` cannot install a package that is not already present, so this cannot
    /// become an install action by another name.
    ///
    /// Two things about it have to be said out loud rather than discovered:
    ///
    /// 1. Naming a package **defeats Ubuntu's phased rollout** for it. `apt-get upgrade`
    ///    defers a phased update; `--only-upgrade <name>` installs it. That is a legitimate
    ///    thing for a user to choose and an illegitimate thing to do to them silently, so the
    ///    UI says so at the moment such a package is selected.
    /// 2. Apt may pull in **dependencies the user did not name**. The preview is the
    ///    simulation, so those appear in it; the same removal guard applies to them.
    UpgradePackages { names: Vec<String> },

    /// Refreshes the named snaps — `snap refresh <name>`.
    ///
    /// Names only: no revision, no channel, no `--classic`. A refresh moves a snap forward on
    /// the channel it is already tracking, which is the only thing this action can express.
    RefreshSnaps { names: Vec<String> },

    /// Updates the **system** Flatpak installation — `flatpak update --system`.
    ///
    /// Fieldless for the same reason as [`Action::CleanSystemFlatpak`], and the **user**
    /// installation is absent for the same reason too: `~/.local/share/flatpak` belongs to the
    /// user, so the app updates it directly without a polkit prompt.
    UpdateSystemFlatpak,

    /// Enables or disables a **system** systemd unit — what starts at boot.
    ///
    /// This is the most consequential thing the helper can be asked to do. Disabling the
    /// wrong unit costs a user their network, their login screen, or their boot, and unlike
    /// a deleted cache file that is not something the app can put back afterwards.
    ///
    /// Four things keep it safe, and the first three live in the helper:
    ///
    /// 1. The name charset below, which keeps a unit name from becoming a flag or a path,
    ///    and the `.service`/`.timer` restriction, which keeps this away from mounts,
    ///    devices and slices entirely.
    /// 2. [`PROTECTED_UNITS`], refused outright — including when reached through an
    ///    **alias**. `display-manager.service` resolves to `gdm.service`, so the helper
    ///    compares the `Id` systemd itself reports, not the string it was handed.
    /// 3. A re-read of `UnitFileState`: only a unit systemd currently calls `enabled` may be
    ///    disabled, and only one it calls `disabled` may be enabled. `static`, `masked`,
    ///    `generated`, `alias` and `indirect` are all refused.
    /// 4. What this action deliberately **cannot** do. There is no `--now`, so nothing
    ///    running is stopped and nothing stopped is started; the change takes effect at the
    ///    next boot. There is no masking. And it is its own inverse: every change it makes
    ///    is undone by the same action with `enabled` flipped.
    ///
    /// The **user** manager is not here, for the same reason the user Flatpak installation
    /// is not: `systemctl --user` needs no privilege, so the app does it directly.
    SetSystemUnitEnabled { unit: String, enabled: bool },

    /// Starts or stops `docker.service` **right now** — the one thing
    /// [`Action::SetSystemUnitEnabled`] deliberately refuses to do for any unit.
    ///
    /// A different, narrower action rather than a `--now` flag added to the one above, on
    /// purpose. `SetSystemUnitEnabled`'s safety case rests on "nothing running is stopped and
    /// nothing stopped is started" holding for *every* caller-named unit in
    /// `/etc/systemd/system`; widening that for one unit would widen it for all of them. This
    /// action instead carries **no unit name at all** — `"docker.service"` is a literal in the
    /// helper, so no string this request carries ever reaches `systemctl`, and the unit-name
    /// charset, alias-resolution and [`PROTECTED_UNITS`] machinery `SetSystemUnitEnabled` needs
    /// do not apply here by construction. (`docker.service` is not on `PROTECTED_UNITS` either
    /// way — nothing else can ever be named through this action for it to matter.)
    ///
    /// This is a different kind of privileged operation than the Docker tab's usual stance.
    /// Granting `docker` group membership (which the tab documents, and never automates) is
    /// permanent and root-equivalent — a password prompt on top of that would be theatre.
    /// Starting or stopping the systemd unit is bounded, typed, reversible with the same
    /// button, and audited exactly like every other action here — the shape
    /// `SetSystemUnitEnabled` already established as safe to gate behind `pkexec`.
    ///
    /// The helper still re-reads `LoadState` before acting: a unit systemd has never heard of
    /// is refused with a clear reason rather than handed to `systemctl` to fail on.
    SetDockerServiceActive { active: bool },

    /// Names the processes holding the given socket inodes open — and does nothing else.
    ///
    /// This is the first capability in this enum that only **looks**. No process is
    /// signalled, no file is written, nothing under `/proc` is modified. It exists because
    /// `/proc/<pid>/fd/` is `EACCES` for processes the user does not own, which is why an
    /// unprivileged scan cannot name what is holding port 22 — the third of listening
    /// sockets a user most wants to see.
    ///
    /// Five things keep it narrow, and the last three live in the helper:
    ///
    /// 1. The field is `Vec<u64>`. There is no string, no path and no flag shape here, so
    ///    there is nothing to escape or traverse with — the validation below is a bound and
    ///    a zero check, not a charset.
    /// 2. An empty list is refused rather than read as "identify everything". A capability
    ///    that widens when its argument is omitted is the shape this project avoids.
    /// 3. The helper **re-derives the live socket set** from [`PROC_NET_TABLES`] and returns
    ///    nothing for an inode that is not currently a socket, so this cannot be turned into
    ///    a probe for arbitrary inodes on the machine.
    /// 4. It returns `comm` and `start_time` only, never `cmdline`. A command line can carry
    ///    passwords and tokens, and every process this action is useful for belongs to
    ///    somebody else. That is a deliberate narrowing: `cmdline` would make the feature
    ///    slightly nicer and would leak other users' secrets.
    /// 5. `start_time` is returned because it is what makes a subsequent
    ///    [`Action::TerminateProcess`] safe against pid reuse — the identification and any
    ///    later kill have to agree on which process they mean.
    IdentifySockets { inodes: Vec<u64> },

    /// Drops the kernel's reclaimable page cache — the Home dashboard's "RAM Page Cache"
    /// card, the one card in that hub that changes the machine rather than only reporting
    /// on it.
    ///
    /// Fieldless, like [`Action::CleanSystemFlatpak`]: there is no caller-supplied data, so
    /// there is nothing to inject and nothing to validate. What this action does is fixed by
    /// the helper, not by the request:
    ///
    /// 1. `sync()` runs first, so the dirty pages already queued for writeback are flushed
    ///    and therefore reclaimable — without it, the figure reported would understate what
    ///    the machine could actually give back.
    /// 2. Exactly `1` is written to [`DROP_CACHES_PATH`], never `2` or `3`. See that
    ///    constant's own doc for why: this action reclaims page cache and nothing else, so a
    ///    dentry or inode cache is never touched by it.
    /// 3. The kernel repopulates whatever it evicts on the next read that needs it — this is
    ///    a "hint" the kernel already exposes for exactly this purpose, not a destructive
    ///    operation, which is why it carries a confirmation dialog rather than the
    ///    hold-to-confirm gesture the project reserves for data that does not come back.
    DropPageCache,

    /// Uninstalls an installed rpm package outright — `dnf remove <selector>`.
    ///
    /// `selector` is a **plain rpm package name**, unlike [`Action::UninstallAptPackage`]'s
    /// `name:architecture` selector: Phase 46 already established that `%{ARCH}` is
    /// unrecoverable from the required rpm queryformat and is never part of this app's dnf
    /// data model, so there is nothing to disambiguate.
    ///
    /// The guard is the mirror image of the apt one, but built from scratch: rpm's database
    /// has no Essential/Priority fields the way dpkg's does, so the helper checks the
    /// selector against a hardcoded, hand-maintained protected-package list instead, and
    /// separately confirms the package is currently installed via a fresh `rpm -q`. Neither
    /// check is equivalent to dpkg's real-database-backed guard — see the helper's own doc
    /// comment on that list for why.
    ///
    /// `confirmed_removals` plays the same part as in [`Action::UninstallAptPackage`], with each
    /// package written `name.arch` so two architectures of one library stay distinct.
    UninstallDnfPackage {
        selector: String,
        confirmed_removals: Vec<String>,
    },

    /// Refreshes dnf's repository metadata — `dnf makecache`.
    ///
    /// Fieldless and network-reaching, for the same reason [`Action::RefreshAptIndex`] is a
    /// separate variant from the actions that install: a reviewer can see exactly which
    /// capability each line grants.
    RefreshDnfIndex,

    /// Upgrades every package dnf is willing to upgrade — `dnf upgrade -y`.
    ///
    /// Before executing it, the helper runs the same transaction with `--assumeno` and
    /// refuses the whole thing if dnf says anything would be removed — the same
    /// simulate-then-execute shape [`Action::UpgradeAllPackages`] uses, independently
    /// re-implemented against dnf's own output grammar.
    UpgradeAllDnfPackages,

    /// Upgrades only the packages named — `dnf upgrade -y <names…>`.
    ///
    /// As with [`Action::UpgradePackages`], dnf may pull in dependencies not named here; the
    /// same removal guard applies to them, since the simulation runs over the full
    /// transaction dnf actually proposes, not just the requested names.
    UpgradeDnfPackages { names: Vec<String> },

    /// Deletes cached package files from dnf's download cache — equivalent to
    /// `dnf clean packages`. Never touches the rpm database or `/etc` configs; only files
    /// already sitting under [`DNF_CACHE_ROOT`].
    ///
    /// `paths` come from a scan the app already did; the helper re-validates every one of
    /// them independently, exactly as [`Action::DeleteAptArchives`] does for apt's cache.
    DeleteDnfCache { paths: Vec<PathBuf> },

    /// Uninstalls an installed pacman package outright — `pacman -R --noconfirm <selector>`.
    ///
    /// Plain `-R`, not `-Rs`/`-Rns`: the most conservative variant, leaving now-unneeded
    /// dependencies and configuration files in place — the same restraint
    /// [`Action::UninstallAptPackage`]/[`Action::UninstallDnfPackage`] already show by never
    /// removing more than what was asked for.
    ///
    /// The guard mirrors [`Action::UninstallDnfPackage`]'s: pacman's local database has no
    /// essential-package flag at all (Phase 48 already established this), so the helper
    /// checks the selector against a hardcoded, hand-maintained protected-package list, and
    /// separately confirms the package is currently installed via a fresh `pacman -Q`.
    UninstallPacmanPackage { selector: String },

    /// Syncs pacman's local copy of every repository database — `pacman -Sy --noconfirm`.
    /// Installs and upgrades nothing.
    ///
    /// Ships as its own action, never folded into [`Action::UpgradeAllPacmanPackages`]:
    /// running `-Sy` without soon following it with a full `-Su` is Arch's own documented
    /// "partial upgrade" hazard (a freshly-synced database paired with old installed
    /// packages can resolve dependencies against versions that no longer coexist). The
    /// helper does exactly this one command and nothing more; the UI carries the warning.
    RefreshPacmanIndex,

    /// Upgrades every package pacman is willing to upgrade, using whatever sync database
    /// already exists — `pacman -Su --noconfirm`. Deliberately **not** `-Sy`: refreshing is
    /// [`Action::RefreshPacmanIndex`]'s job alone.
    ///
    /// Before executing it, the helper runs `pacman -Su --print --noconfirm` and refuses the
    /// whole request on any non-zero exit — see `actions::pacman::upgrade_pacman`'s doc
    /// comment for why this fails closed rather than parsing a removal list the way
    /// [`Action::UpgradeAllDnfPackages`]'s guard does: pacman's `--print` is documented only
    /// to print the resolved target list, with no confirmed parallel to dnf's
    /// `--assumeno` transaction summary.
    ///
    /// There is deliberately **no** `UpgradePacmanPackages { names }` variant mirroring
    /// [`Action::UpgradeDnfPackages`]: pacman's own documentation calls upgrading a subset of
    /// packages against a synced database unsafe (a "partial upgrade"), so this app never
    /// offers it.
    UpgradeAllPacmanPackages,

    /// Deletes cached package files from pacman's download cache — equivalent to
    /// `pacman -Sc` restricted to files already sitting under [`PACMAN_CACHE_ROOT`]. Never
    /// touches the pacman database or `/etc` configs.
    ///
    /// `paths` come from a scan the app already did; the helper re-validates every one of
    /// them independently, exactly as [`Action::DeleteDnfCache`] does for dnf's cache.
    DeletePacmanCache { paths: Vec<PathBuf> },
}

/// The signals the helper is willing to send.
///
/// A closed set rather than a raw integer: there is no reason for the UI to be able to
/// send arbitrary signals to arbitrary processes as root.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Signal {
    /// Ask the process to exit, letting it save state and clean up.
    Term,
    /// Force it to stop. Only after `Term` has been given a chance.
    Kill,
}

impl Signal {
    /// The POSIX signal number.
    pub fn number(&self) -> i32 {
        match self {
            Signal::Term => 15,
            Signal::Kill => 9,
        }
    }
}

impl Action {
    /// Stable action name, for audit logs and error messages.
    pub fn name(&self) -> &'static str {
        match self {
            Action::Ping { .. } => "ping",
            Action::TerminateProcess { .. } => "terminate_process",
            Action::DeleteAptArchives { .. } => "delete_apt_archives",
            Action::PurgePackages { .. } => "purge_packages",
            Action::UninstallAptPackage { .. } => "uninstall_apt_package",
            Action::RemoveSnapRevisions { .. } => "remove_snap_revisions",
            Action::RemoveSnap { .. } => "remove_snap",
            Action::CleanSystemFlatpak => "clean_system_flatpak",
            Action::UninstallSystemFlatpak { .. } => "uninstall_system_flatpak",
            Action::RefreshAptIndex => "refresh_apt_index",
            Action::UpgradeAllPackages => "upgrade_all_packages",
            Action::UpgradePackages { .. } => "upgrade_packages",
            Action::RefreshSnaps { .. } => "refresh_snaps",
            Action::UpdateSystemFlatpak => "update_system_flatpak",
            Action::SetSystemUnitEnabled { .. } => "set_system_unit_enabled",
            Action::SetDockerServiceActive { .. } => "set_docker_service_active",
            Action::IdentifySockets { .. } => "identify_sockets",
            Action::DropPageCache => "drop_page_cache",
            Action::UninstallDnfPackage { .. } => "uninstall_dnf_package",
            Action::RefreshDnfIndex => "refresh_dnf_index",
            Action::UpgradeAllDnfPackages => "upgrade_all_dnf_packages",
            Action::UpgradeDnfPackages { .. } => "upgrade_dnf_packages",
            Action::DeleteDnfCache { .. } => "delete_dnf_cache",
            Action::UninstallPacmanPackage { .. } => "uninstall_pacman_package",
            Action::RefreshPacmanIndex => "refresh_pacman_index",
            Action::UpgradeAllPacmanPackages => "upgrade_all_pacman_packages",
            Action::DeletePacmanCache { .. } => "delete_pacman_cache",
        }
    }

    /// Validates arguments **inside** the helper, without trusting the caller.
    ///
    /// Phase 0 checks little because the only action is harmless, but the hook already
    /// exists: from Phase 2 on, filesystem paths flow through here and must be
    /// canonicalised and confined before anything touches the disk.
    pub fn validate(&self) -> Result<(), String> {
        match self {
            Action::Ping { echo } => {
                if echo.len() > MAX_ECHO_LEN {
                    return Err(format!(
                        "ping payload too long: {} bytes, maximum {}",
                        echo.len(),
                        MAX_ECHO_LEN
                    ));
                }
                if echo.contains('\0') {
                    return Err("ping payload contains a null byte".to_string());
                }
                Ok(())
            }

            Action::TerminateProcess {
                pid, start_time, ..
            } => {
                if *pid < MIN_TERMINABLE_PID {
                    return Err(format!(
                        "refusing to signal pid {pid}: only pids {MIN_TERMINABLE_PID} and above may be terminated"
                    ));
                }
                if *start_time == 0 {
                    // Without it there is nothing to check the pid against, and the guard
                    // against pid reuse would be bypassed.
                    return Err("a start time is required to terminate a process".to_string());
                }
                Ok(())
            }

            Action::DeleteAptArchives { paths } => {
                if paths.is_empty() {
                    return Err("no paths given to delete".to_string());
                }
                if paths.len() > MAX_DELETE_PATHS {
                    return Err(format!(
                        "too many paths in one request: {}, maximum {}",
                        paths.len(),
                        MAX_DELETE_PATHS
                    ));
                }
                for path in paths {
                    confine_to_apt_archives(path)?;
                }
                Ok(())
            }

            Action::PurgePackages { selectors } => {
                if selectors.is_empty() {
                    return Err("no packages given to purge".to_string());
                }
                if selectors.len() > MAX_PURGE_PACKAGES {
                    return Err(format!(
                        "too many packages in one request: {}, maximum {}",
                        selectors.len(),
                        MAX_PURGE_PACKAGES
                    ));
                }
                for selector in selectors {
                    validate_package_selector(selector)?;
                }
                Ok(())
            }

            Action::UninstallAptPackage {
                selector,
                confirmed_removals,
            } => {
                validate_package_selector(selector)?;
                validate_confirmed_removals(confirmed_removals, validate_package_selector)
            }

            Action::RemoveSnapRevisions { revisions } => {
                if revisions.is_empty() {
                    return Err("no snap revisions given to remove".to_string());
                }
                if revisions.len() > MAX_SNAP_REVISIONS {
                    return Err(format!(
                        "too many revisions in one request: {}, maximum {}",
                        revisions.len(),
                        MAX_SNAP_REVISIONS
                    ));
                }
                for revision in revisions {
                    validate_snap_selector(revision)?;
                }
                Ok(())
            }

            Action::RemoveSnap { name } => validate_snap_name(name),

            // Nothing to validate: the variant carries no data. This arm is here to say so
            // deliberately, so it does not read as a case somebody forgot to fill in.
            Action::CleanSystemFlatpak => Ok(()),

            Action::UninstallSystemFlatpak { app_id } => validate_flatpak_app_id(app_id),

            // Fieldless, like CleanSystemFlatpak: nothing to validate because nothing is
            // caller-supplied. The safety of these two lives in the helper, which decides
            // what apt and flatpak are asked to do without reading anything from the request.
            Action::RefreshAptIndex | Action::UpdateSystemFlatpak | Action::UpgradeAllPackages => {
                Ok(())
            }

            Action::UpgradePackages { names } => {
                if names.is_empty() {
                    return Err("no packages given to upgrade".to_string());
                }
                if names.len() > MAX_UPGRADE_PACKAGES {
                    return Err(format!(
                        "too many packages in one request: {}, maximum {}",
                        names.len(),
                        MAX_UPGRADE_PACKAGES
                    ));
                }
                for name in names {
                    validate_package_selector(name)?;
                }
                Ok(())
            }

            Action::RefreshSnaps { names } => {
                if names.is_empty() {
                    return Err("no snaps given to refresh".to_string());
                }
                if names.len() > MAX_REFRESH_SNAPS {
                    return Err(format!(
                        "too many snaps in one request: {}, maximum {}",
                        names.len(),
                        MAX_REFRESH_SNAPS
                    ));
                }
                for name in names {
                    validate_snap_name(name)?;
                }
                Ok(())
            }

            Action::SetSystemUnitEnabled { unit, .. } => {
                validate_unit_name(unit)?;
                if is_protected_unit(unit) {
                    return Err(protected_unit_refusal(unit));
                }
                Ok(())
            }

            // Nothing to validate: the only field is a bool, and the unit name this action
            // acts on is a literal inside the helper, never a value the caller supplies.
            Action::SetDockerServiceActive { .. } => Ok(()),

            Action::IdentifySockets { inodes } => {
                if inodes.is_empty() {
                    // Never "identify everything": an omitted argument must not widen what
                    // the helper does.
                    return Err("no socket inodes given to identify".to_string());
                }
                if inodes.len() > MAX_IDENTIFY_INODES {
                    return Err(format!(
                        "too many inodes in one request: {}, maximum {}",
                        inodes.len(),
                        MAX_IDENTIFY_INODES
                    ));
                }
                if inodes.contains(&0) {
                    // Inode 0 is what an unset field looks like, and no socket ever has it.
                    return Err("0 is not a socket inode".to_string());
                }
                Ok(())
            }

            // Nothing to validate: fieldless, like CleanSystemFlatpak. What this action does
            // (sync, then write a fixed "1" to a fixed path) is decided entirely inside the
            // helper and never reads anything from the request.
            Action::DropPageCache => Ok(()),

            Action::UninstallDnfPackage {
                selector,
                confirmed_removals,
            } => {
                validate_rpm_package_selector(selector)?;
                validate_confirmed_removals(confirmed_removals, validate_rpm_package_selector)
            }

            // Fieldless, like RefreshAptIndex: what this does is decided entirely inside the
            // helper.
            Action::RefreshDnfIndex | Action::UpgradeAllDnfPackages => Ok(()),

            Action::UpgradeDnfPackages { names } => {
                if names.is_empty() {
                    return Err("no packages given to upgrade".to_string());
                }
                if names.len() > MAX_UPGRADE_PACKAGES {
                    return Err(format!(
                        "too many packages in one request: {}, maximum {}",
                        names.len(),
                        MAX_UPGRADE_PACKAGES
                    ));
                }
                for name in names {
                    validate_rpm_package_selector(name)?;
                }
                Ok(())
            }

            Action::DeleteDnfCache { paths } => {
                if paths.is_empty() {
                    return Err("no paths given to delete".to_string());
                }
                if paths.len() > MAX_DELETE_PATHS {
                    return Err(format!(
                        "too many paths in one request: {}, maximum {}",
                        paths.len(),
                        MAX_DELETE_PATHS
                    ));
                }
                for path in paths {
                    confine_to_dnf_cache(path)?;
                }
                Ok(())
            }

            Action::UninstallPacmanPackage { selector } => {
                validate_pacman_package_selector(selector)
            }

            // Fieldless, like RefreshDnfIndex/UpgradeAllDnfPackages: what these do is decided
            // entirely inside the helper.
            Action::RefreshPacmanIndex | Action::UpgradeAllPacmanPackages => Ok(()),

            Action::DeletePacmanCache { paths } => {
                if paths.is_empty() {
                    return Err("no paths given to delete".to_string());
                }
                if paths.len() > MAX_DELETE_PATHS {
                    return Err(format!(
                        "too many paths in one request: {}, maximum {}",
                        paths.len(),
                        MAX_DELETE_PATHS
                    ));
                }
                for path in paths {
                    confine_to_pacman_cache(path)?;
                }
                Ok(())
            }
        }
    }
}

/// Checks a `name:revision` snap selector against snapd's own naming rules.
///
/// As with [`validate_package_selector`], the narrow charset is what rules out command-line
/// injection by construction: no space, no slash, no NUL, no `..`, and it cannot begin with
/// `-`, so a selector can never be read by `snap` as a flag or a path.
///
/// Both halves are required. A bare snap name would reach `snap remove` without
/// `--revision` and take the whole snap and its data with it, which is emphatically not
/// what this action is for.
pub fn validate_snap_selector(selector: &str) -> Result<(), String> {
    let Some((name, revision)) = selector.split_once(':') else {
        return Err(format!(
            "{selector:?} is not a name:revision selector: a revision is required, because \
             removing a snap without one would delete the snap and its data"
        ));
    };

    validate_snap_name(name)?;
    validate_snap_revision(revision)?;

    Ok(())
}

/// The name half, checked against snapd's charset.
///
/// snapd's rule: 1–40 characters of lowercase letters, digits and hyphens; it must start
/// with a letter or digit and must not end with a hyphen.
pub fn validate_snap_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("empty snap name".to_string());
    }
    if name.len() > MAX_SNAP_NAME_LEN {
        return Err(format!(
            "snap name too long: {} characters, maximum {}",
            name.len(),
            MAX_SNAP_NAME_LEN
        ));
    }

    let bytes = name.as_bytes();
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        // Catches a leading '-', which snap would read as a flag, and a leading '.' or
        // '/', where a traversal attempt would have to begin.
        return Err(format!(
            "{name:?} must start with a lowercase letter or a digit"
        ));
    }
    // A trailing hyphen is not a security problem, but snapd rejects it, so accepting it
    // here would only turn a clear message into an opaque failure from the subprocess.
    if bytes[bytes.len() - 1] == b'-' {
        return Err(format!("{name:?} must not end with a hyphen"));
    }

    if let Some(bad) = name
        .bytes()
        .find(|b| !(b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-'))
    {
        return Err(format!(
            "{name:?} contains a character that is not valid in a snap name: {:?}",
            bad as char
        ));
    }

    Ok(())
}

/// The revision half: either digits, or `x` followed by digits.
///
/// The `x` form is what snapd assigns to a locally sideloaded snap. Omitting it would
/// silently make sideloaded revisions impossible to clean up — they would show in the scan
/// and then be refused at the helper with no explanation the user could act on.
fn validate_snap_revision(revision: &str) -> Result<(), String> {
    let digits = revision.strip_prefix('x').unwrap_or(revision);

    if digits.is_empty() {
        return Err(format!("{revision:?} is not a revision: no digits"));
    }
    if digits.len() > 12 {
        // Well past anything snapd issues; a bound so the field cannot carry a payload.
        return Err(format!("{revision:?} is too long to be a revision"));
    }
    if !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!(
            "{revision:?} is not a revision: expected digits, optionally prefixed with 'x' \
             for a sideloaded snap"
        ));
    }

    Ok(())
}

/// Checks a `name` or `name:architecture` selector against dpkg's own naming rules.
///
/// This is what makes command-line injection impossible **by construction** rather than by
/// escaping: the accepted charset has no space, no slash, no dot-dot, no NUL, and cannot
/// begin with `-`. A selector that passes this can never be read by `dpkg` as a flag, a
/// path, or a second argument, whatever the caller sent.
///
/// The rules are dpkg's: at least two characters, starting with an alphanumeric, and made up
/// of lowercase alphanumerics plus `+`, `-` and `.`.
pub fn validate_package_selector(selector: &str) -> Result<(), String> {
    let (name, architecture) = match selector.split_once(':') {
        Some((name, architecture)) => (name, Some(architecture)),
        None => (selector, None),
    };

    validate_package_name(name)?;

    if let Some(architecture) = architecture {
        if architecture.is_empty() {
            return Err(format!("{selector:?} has an empty architecture"));
        }
        if !architecture
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return Err(format!(
                "{architecture:?} is not a valid architecture: only lowercase letters, digits and '-' are allowed"
            ));
        }
    }

    Ok(())
}

/// The name half of a selector, checked against dpkg's charset.
fn validate_package_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("empty package name".to_string());
    }
    if name.len() < 2 {
        return Err(format!(
            "{name:?} is too short to be a package name: dpkg requires at least two characters"
        ));
    }
    if name.len() > MAX_PACKAGE_NAME_LEN {
        return Err(format!(
            "package name too long: {} characters, maximum {}",
            name.len(),
            MAX_PACKAGE_NAME_LEN
        ));
    }

    let first = name.as_bytes()[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        // Catches a leading '-' — which dpkg would read as a flag — and a leading '.' or
        // '/', which is where a path traversal attempt would have to start.
        return Err(format!(
            "{name:?} must start with a lowercase letter or a digit"
        ));
    }

    if let Some(bad) = name.bytes().find(|b| {
        !(b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.'))
    }) {
        return Err(format!(
            "{name:?} contains a character that is not valid in a package name: {:?}",
            bad as char
        ));
    }

    Ok(())
}

/// Checks a Flatpak application id before it is ever passed to `flatpak`.
///
/// This does not attempt to reproduce Flatpak's full reverse-DNS grammar — it only has to
/// rule out command-line injection and path traversal by construction, the same bar every
/// other selector in this file is held to: no space, no slash, no NUL, no `..`, and it cannot
/// begin with `-`, so an id can never be read by `flatpak` as a flag or a path. Requiring at
/// least one `.` keeps out anything that could not possibly be a real application id, without
/// pretending to validate the reverse-DNS structure flatpak itself already enforces.
pub fn validate_flatpak_app_id(app_id: &str) -> Result<(), String> {
    if app_id.is_empty() {
        return Err("empty Flatpak application id".to_string());
    }
    if app_id.len() > MAX_FLATPAK_APP_ID_LEN {
        return Err(format!(
            "Flatpak application id too long: {} characters, maximum {}",
            app_id.len(),
            MAX_FLATPAK_APP_ID_LEN
        ));
    }

    let first = app_id.as_bytes()[0];
    if !first.is_ascii_alphanumeric() {
        // Catches a leading '-', which flatpak would read as a flag, and a leading '.' or
        // '/', where a traversal attempt would have to begin.
        return Err(format!("{app_id:?} must start with a letter or a digit"));
    }

    if let Some(bad) = app_id
        .bytes()
        .find(|b| !(b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_')))
    {
        return Err(format!(
            "{app_id:?} contains a character that is not valid in a Flatpak application id: {:?}",
            bad as char
        ));
    }

    if !app_id.contains('.') {
        return Err(format!(
            "{app_id:?} is not a Flatpak application id: expected a reverse-DNS id such as \
             'org.mozilla.firefox'"
        ));
    }
    if app_id.contains("..") || app_id.ends_with('.') {
        return Err(format!("{app_id:?} must not contain '..' or end with '.'"));
    }

    Ok(())
}

/// Checks an rpm package name before it is ever passed to `dnf`/`rpm`.
///
/// This is **not** [`validate_package_selector`] — rpm's naming rules genuinely differ from
/// dpkg's: uppercase letters and `_` are common in real rpm names (`NetworkManager`,
/// `python3_pip`-style packages), where dpkg is lowercase-only. Reusing the dpkg validator
/// here would wrongly reject valid rpm package names, so this is a separate, from-scratch
/// charset check, held to the same injection-proofing bar: no space, no slash, no `..`, no
/// NUL, and it cannot begin with `-`, so a name can never be read by `dnf`/`rpm` as a flag or
/// a path.
///
/// Unlike [`validate_package_selector`], there is no `:`-splitting: a dnf selector is a
/// plain name only, since Phase 46 established `%{ARCH}` is unrecoverable and never part of
/// this app's dnf data model.
pub fn validate_rpm_package_selector(selector: &str) -> Result<(), String> {
    if selector.is_empty() {
        return Err("empty rpm package name".to_string());
    }
    if selector.len() > MAX_PACKAGE_NAME_LEN {
        return Err(format!(
            "rpm package name too long: {} characters, maximum {}",
            selector.len(),
            MAX_PACKAGE_NAME_LEN
        ));
    }

    let first = selector.as_bytes()[0];
    if !first.is_ascii_alphanumeric() {
        // Catches a leading '-' — which dnf/rpm would read as a flag — and a leading '.' or
        // '/', which is where a path traversal attempt would have to start.
        return Err(format!("{selector:?} must start with a letter or a digit"));
    }

    if let Some(bad) = selector
        .bytes()
        .find(|b| !(b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.' | b'_')))
    {
        return Err(format!(
            "{selector:?} contains a character that is not valid in an rpm package name: {:?}",
            bad as char
        ));
    }

    // dnf installs a file with this name, if there is one, instead of looking for a package.
    if selector.to_ascii_lowercase().ends_with(".rpm") {
        return Err(format!(
            "{selector:?} is a package file, not a package name"
        ));
    }

    Ok(())
}

/// Resolves `path` and checks it is a package file inside `root`.
///
/// Containment alone is not enough: apt keeps its `lock` file and the half-finished downloads in
/// `partial/` under the same directory, and dnf keeps its repository metadata there.
fn confine_to_cache(
    path: &Path,
    root: &str,
    is_package_file: fn(&Path) -> bool,
) -> Result<(), String> {
    let root = Path::new(root)
        .canonicalize()
        .map_err(|e| format!("{root} is not accessible: {e}"))?;
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("cannot resolve {}: {e}", path.display()))?;
    let Ok(relative) = canonical.strip_prefix(&root) else {
        return Err(format!(
            "{} is not inside {}",
            canonical.display(),
            root.display()
        ));
    };
    if !is_package_file(relative) {
        return Err(format!(
            "{} is not a cached package file",
            canonical.display()
        ));
    }
    Ok(())
}

/// The file name of `relative` if it sits directly in the cache root.
fn top_level_name(relative: &Path) -> Option<&str> {
    let mut components = relative.components();
    let name = components.next()?.as_os_str().to_str()?;
    components.next().is_none().then_some(name)
}

/// Whether a path relative to [`APT_ARCHIVES_ROOT`] is a finished package download.
#[must_use]
pub fn is_apt_archive_file(relative: &Path) -> bool {
    top_level_name(relative).is_some_and(|n| n.ends_with(".deb") || n.ends_with(".udeb"))
}

/// Whether a path relative to [`DNF_CACHE_ROOT`] is a package download, at any depth.
#[must_use]
pub fn is_dnf_cache_file(relative: &Path) -> bool {
    relative.extension().is_some_and(|e| e == "rpm")
}

/// Whether a path relative to [`PACMAN_CACHE_ROOT`] is a package download.
#[must_use]
pub fn is_pacman_cache_file(relative: &Path) -> bool {
    top_level_name(relative)
        .is_some_and(|n| n.ends_with(".pkg.tar.zst") || n.ends_with(".pkg.tar.xz"))
}

/// Checks the list of packages the user confirmed: present, bounded, every name valid and given
/// once, so that its length is the number of packages that go.
///
/// Whether it matches what the package manager would really do is the helper's question, asked
/// again at the moment of acting.
fn validate_confirmed_removals(
    names: &[String],
    validate_name: fn(&str) -> Result<(), String>,
) -> Result<(), String> {
    if names.is_empty() {
        return Err("no confirmed removals given: nothing was shown to the user".to_string());
    }
    if names.len() > MAX_CONFIRMED_REMOVALS {
        return Err(format!(
            "too many packages in one removal: {}, maximum {MAX_CONFIRMED_REMOVALS}",
            names.len()
        ));
    }
    for (index, name) in names.iter().enumerate() {
        validate_name(name)?;
        if names[..index].contains(name) {
            return Err(format!("{name} is listed twice"));
        }
    }
    Ok(())
}

/// Packages CLeanux never uninstalls through dnf, whatever the caller asks.
///
/// dpkg marks packages `Essential` and gives them a `Priority`; rpm's database has neither, so
/// this list is the substitute: hand-maintained and necessarily incomplete. It names what would
/// cost the user their boot, their network or their package manager. It lives here so the
/// preview can say no before the password prompt; the helper is still the one that enforces it.
pub const DNF_PROTECTED_PACKAGES: &[&str] = &[
    // The kernel, and the tools this app itself needs to still be able to act afterward.
    "kernel",
    "kernel-core",
    "kernel-modules",
    "kernel-modules-core",
    "systemd",
    "systemd-udev",
    "glibc",
    "glibc-common",
    "rpm",
    "rpm-libs",
    "dnf",
    "dnf5",
    "dnf-data",
    "bash",
    "coreutils",
    "filesystem",
    "polkit",
    // Networking: removing this remotely and the machine is gone.
    "NetworkManager",
    // Getting the machine to boot at all.
    "grub2-common",
    "grub2-efi-x64",
    "grub2-pc",
    "shim-x64",
    "fedora-release",
    // Security policy and privilege escalation itself.
    "selinux-policy",
    "selinux-policy-targeted",
    "sudo",
    "pam",
];

/// Whether `name` is on [`DNF_PROTECTED_PACKAGES`], case-insensitively.
#[must_use]
pub fn is_dnf_protected(name: &str) -> bool {
    DNF_PROTECTED_PACKAGES
        .iter()
        .any(|protected| protected.eq_ignore_ascii_case(name))
}

/// Canonicalises `path` and checks it truly resolves inside [`DNF_CACHE_ROOT`].
///
/// Identical shape to [`confine_to_apt_archives`]: canonicalising rather than comparing the
/// raw string is what catches a symlink planted inside the cache directory pointing
/// somewhere else.
fn confine_to_dnf_cache(path: &Path) -> Result<(), String> {
    confine_to_cache(path, DNF_CACHE_ROOT, is_dnf_cache_file)
}

/// Checks a pacman package name before it is ever passed to `pacman`.
///
/// This is **not** [`validate_rpm_package_selector`] — Arch's own packaging guidelines
/// restrict package names to **lowercase** letters, digits, and `@._+-` (rpm, by contrast,
/// commonly uses uppercase, e.g. `NetworkManager`). Reusing the rpm validator here would
/// wrongly *accept* an uppercase name pacman itself would never have, which is not the
/// direction a validator is allowed to be wrong in. Held to the same injection-proofing
/// bar: no space, no slash, no `..`, no NUL, and it cannot begin with `-`, so a name can
/// never be read by `pacman` as a flag or a path.
///
/// No `:`-splitting, same as [`validate_rpm_package_selector`]: a bare name only, since
/// Phase 48 never modeled an arch-qualified pacman selector.
pub fn validate_pacman_package_selector(selector: &str) -> Result<(), String> {
    if selector.is_empty() {
        return Err("empty pacman package name".to_string());
    }
    if selector.len() > MAX_PACKAGE_NAME_LEN {
        return Err(format!(
            "pacman package name too long: {} characters, maximum {}",
            selector.len(),
            MAX_PACKAGE_NAME_LEN
        ));
    }

    let first = selector.as_bytes()[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        // Catches a leading '-' — which pacman would read as a flag — and a leading '.' or
        // '/', which is where a path traversal attempt would have to start, and any
        // uppercase letter, which is never valid in a real pacman package name.
        return Err(format!(
            "{selector:?} must start with a lowercase letter or a digit"
        ));
    }

    if let Some(bad) = selector.bytes().find(|b| {
        !(b.is_ascii_lowercase()
            || b.is_ascii_digit()
            || matches!(b, b'@' | b'.' | b'_' | b'+' | b'-'))
    }) {
        return Err(format!(
            "{selector:?} contains a character that is not valid in a pacman package name: {:?}",
            bad as char
        ));
    }

    Ok(())
}

/// Canonicalises `path` and checks it truly resolves inside [`PACMAN_CACHE_ROOT`].
///
/// Identical shape to [`confine_to_dnf_cache`].
fn confine_to_pacman_cache(path: &Path) -> Result<(), String> {
    confine_to_cache(path, PACMAN_CACHE_ROOT, is_pacman_cache_file)
}

/// Canonicalises `path` and checks it truly resolves inside [`APT_ARCHIVES_ROOT`].
///
/// Canonicalising rather than comparing the raw string is what catches a symlink planted
/// inside the archives directory pointing somewhere else: `..` components and symlink
/// targets are both resolved before the containment check runs. A path that does not exist
/// is rejected too — there is nothing to delete, and silently ignoring it would let a typo
/// masquerade as a completed cleanup.
fn confine_to_apt_archives(path: &Path) -> Result<(), String> {
    confine_to_cache(path, APT_ARCHIVES_ROOT, is_apt_archive_file)
}

/// The outcome of an action that ran successfully.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum ActionResult {
    Pong {
        echo: String,
    },
    /// The signal was delivered. Not a promise that the process has exited: `Term` asks
    /// politely and a process may take time, or decline.
    Signalled {
        pid: i32,
    },
    /// Files were removed from apt's archive cache.
    Deleted {
        count: usize,
        bytes_freed: u64,
    },
    /// Residual packages were purged. `purged` names exactly what dpkg was asked to remove,
    /// so the UI reports what happened rather than echoing back what was requested.
    Purged {
        purged: Vec<String>,
    },
    /// An apt package was uninstalled. `name` is the selector dpkg actually acted on, not
    /// necessarily byte-for-byte what the request sent, since the helper resolves it against
    /// the currently-installed package before acting.
    AptPackageUninstalled {
        name: String,
    },
    /// Snap revisions were removed.
    ///
    /// `snap remove` takes one snap per invocation, so unlike a single `dpkg --purge` this
    /// is a loop and partial success is a real outcome. Reporting it as two lists rather
    /// than one count is the difference between the UI telling the truth and telling the
    /// user what they hoped to hear.
    SnapRevisionsRemoved {
        removed: Vec<String>,
        failed: Vec<String>,
    },
    /// A snap was removed outright, along with its data.
    SnapUninstalled {
        name: String,
    },
    /// Unused Flatpak runtimes were removed from the system installation. `removed` is the
    /// list the helper enumerated immediately before acting, which is also what it audited.
    FlatpakCleaned {
        removed: Vec<String>,
    },
    /// An application was uninstalled from the system Flatpak installation.
    SystemFlatpakUninstalled {
        app_id: String,
    },
    /// The package index was refreshed. `sources_failed` carries the repositories apt could
    /// not reach: a refresh that half worked is reported as one, because the alternative is a
    /// green tick over a stale index.
    AptIndexRefreshed {
        sources_failed: Vec<String>,
    },
    /// Packages were upgraded.
    ///
    /// `upgraded` is what apt actually installed, read from its own output rather than echoed
    /// back from the request — the two differ whenever a dependency came along.
    ///
    /// `config_files_kept` names any `.dpkg-dist` file the upgrade left behind. Those are the
    /// config files where the user's edited version was kept and the maintainer's new version
    /// written beside it. dpkg says this once, in a wall of scrolling text nobody reads; a
    /// tool that has the output in hand and does not surface it is choosing not to tell them.
    ///
    /// `reboot_required` is read after the fact, because an upgrade that needs a restart is
    /// not finished, and nothing else in the desktop will mention it.
    AptUpgraded {
        upgraded: Vec<String>,
        config_files_kept: Vec<String>,
        reboot_required: bool,
    },
    /// Snaps were refreshed. Two lists rather than one count, as with
    /// [`ActionResult::SnapRevisionsRemoved`]: `snap refresh` takes one snap per invocation,
    /// so partial success is a real outcome.
    SnapsRefreshed {
        refreshed: Vec<String>,
        failed: Vec<String>,
    },
    /// The system Flatpak installation was updated. `refs` is what flatpak reported changing.
    SystemFlatpakUpdated {
        refs: Vec<String>,
    },
    /// A system unit was enabled or disabled. `unit` is the name systemd resolved, which
    /// is not always the one that was requested — an alias resolves to its target.
    ///
    /// `note` carries what the user needs to know and `systemctl` would not have said:
    /// that nothing was started or stopped, and whether something still activates the
    /// unit on demand regardless.
    UnitEnablementChanged {
        unit: String,
        enabled: bool,
        note: Option<String>,
    },
    /// `docker.service` was started or stopped, right now — see
    /// [`Action::SetDockerServiceActive`]. `note` carries `systemctl`'s own account when there
    /// is one worth surfacing (e.g. still socket-activated after a stop).
    DockerServiceActiveChanged {
        active: bool,
        note: Option<String>,
    },
    /// The sockets the helper was able to name.
    ///
    /// `requested` is echoed back as a count so the UI can say "12 of 17 named" rather than
    /// presenting a shorter list as if it were the whole answer. An inode can be missing
    /// because its holder exited between the scan and the authentication, or because it was
    /// no longer a live socket at all — either way it is absent, never guessed at.
    ///
    /// `truncated` is `true` when the walk stopped early against one of the fixed
    /// `MAX_SOCKET_HOLDERS`/`MAX_FDS_PER_PROCESS`/`IDENTIFY_SOCKETS_DEADLINE` limits rather
    /// than because it finished — `holders` may then be incomplete even for inodes that are
    /// still live, and the UI says so instead of presenting a partial answer as final.
    SocketsIdentified {
        requested: usize,
        holders: Vec<IdentifiedSocket>,
        truncated: bool,
    },
    /// The page cache was dropped. Both figures are read from `/proc/meminfo` by the helper
    /// itself, immediately before and after — never echoed from a value the caller supplied —
    /// so the UI reports what the kernel actually reclaimed rather than a number the request
    /// merely hoped for.
    PageCacheDropped {
        cached_before_kilobytes: u64,
        cached_after_kilobytes: u64,
    },
    /// dnf's repository metadata was refreshed. `repos_failed` mirrors
    /// [`ActionResult::AptIndexRefreshed`]'s `sources_failed`.
    DnfIndexRefreshed {
        repos_failed: Vec<String>,
    },
    /// dnf packages were upgraded.
    ///
    /// There is deliberately no `config_files_kept` field here, unlike
    /// [`ActionResult::AptUpgraded`]: residual/orphaned-config handling for rpm is out of
    /// scope for this whole initiative, so nothing here should imply that concept exists for
    /// dnf.
    ///
    /// `reboot_required` is a **heuristic**, not an authoritative read the way apt's
    /// `/var/run/reboot-required` file is: Fedora has no equivalent convention. It is set
    /// `true` only when a kernel package name appears among `upgraded`.
    DnfUpgraded {
        upgraded: Vec<String>,
        reboot_required: bool,
    },
    /// An rpm package was uninstalled. `name` is the selector `dnf` actually acted on.
    DnfPackageUninstalled {
        name: String,
    },
    /// pacman's local repository databases were synced (`pacman -Sy`).
    ///
    /// No `repos_failed` field, unlike [`ActionResult::DnfIndexRefreshed`]: `pacman -Sy`'s
    /// failure mode is a single overall exit code, not per-repository reporting the way
    /// `dnf makecache`'s output is — a failed sync surfaces as `Response::Failed`, not a
    /// partial success here.
    PacmanIndexRefreshed,
    /// pacman packages were upgraded.
    ///
    /// No `config_files_kept` field, for the same reason [`ActionResult::DnfUpgraded`] has
    /// none: residual/orphaned-config handling is out of scope for this whole initiative.
    ///
    /// `reboot_required` is a **heuristic** against a hand-maintained Arch kernel-package
    /// name list, not an authoritative read — Arch has no reboot-required convention of its
    /// own, and the list is necessarily non-exhaustive (an unofficial kernel package such as
    /// `linux-xanmod` is not covered).
    PacmanUpgraded {
        upgraded: Vec<String>,
        reboot_required: bool,
    },
    /// A pacman package was uninstalled. `name` is the selector `pacman` actually acted on.
    PacmanPackageUninstalled {
        name: String,
    },
}

/// One process found holding one socket inode.
///
/// Several entries may share an `inode`: after `fork` two processes genuinely hold the same
/// socket, and naming both is the truth where picking one would be a guess.
///
/// There is no `cmdline` field, and that absence is the point rather than an omission — see
/// [`Action::IdentifySockets`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdentifiedSocket {
    pub inode: u64,
    pub pid: i32,
    pub comm: String,
    pub start_time: u64,
}

/// The helper's reply on stdout.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Response {
    /// The action ran.
    Ok { result: ActionResult },
    /// Rejected before execution: nothing was touched.
    Rejected { reason: String },
    /// Valid but failed partway through: the system may have been modified.
    Failed { reason: String },
}

impl Response {
    /// The exit code matching this response.
    pub fn exit_code(&self) -> i32 {
        match self {
            Response::Ok { .. } => EXIT_OK,
            Response::Failed { .. } => EXIT_FAILED,
            Response::Rejected { .. } => EXIT_REJECTED,
        }
    }
}

/// Parses raw request text, applying in order: size limit, deserialisation, protocol
/// version check, argument validation.
///
/// Shared between the helper and its tests, so what the tests verify is exactly what runs
/// as root.
pub fn parse_request(raw: &str) -> Result<Request, String> {
    if raw.len() > MAX_REQUEST_BYTES {
        return Err(format!(
            "request too large: {} bytes, maximum {}",
            raw.len(),
            MAX_REQUEST_BYTES
        ));
    }

    let request: Request = serde_json::from_str(raw).map_err(|e| format!("invalid JSON: {e}"))?;

    if request.protocol_version != PROTOCOL_VERSION {
        return Err(format!(
            "unsupported protocol version: {}, expected {}",
            request.protocol_version, PROTOCOL_VERSION
        ));
    }

    request.action.validate()?;

    Ok(request)
}
