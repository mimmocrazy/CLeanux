//! Enumerating desktop applications pacman installed — the Arch half of Phase 33's unified
//! uninstaller, mirroring `cleanux-dpkg::installed`'s and `cleanux-dnf`'s own shape as closely
//! as pacman's on-disk format allows.
//!
//! # Why no subprocess at all
//!
//! rpm's package database is a binary Berkeley DB with no flat text form, which is why
//! `cleanux-dnf` shells out to `rpm -qa`/`rpm -qf`. Pacman's local database has no such
//! constraint: `/var/lib/pacman/local/<name>-<version>/desc` is one small plain-text file per
//! installed package, and a sibling `files` file in the same directory lists every path that
//! package owns. This is structurally much closer to `cleanux-dpkg`'s own approach
//! (`/var/lib/dpkg/status`, one flat file, read directly) than to `cleanux-dnf`'s — so this
//! crate parses these files directly and never spawns a subprocess for the scan itself, not
//! even one call per package. Desktop-file ownership is resolved by building one path→package
//! index from every installed package's `files` file, which is both correct (the index is
//! built by our own code, not parsed from a tool's ambiguous stdout) and inherently fast.
//!
//! # Paths in `files` have no leading slash
//!
//! Every path pacman's `files` format lists is relative to `/` — `usr/share/applications/
//! foo.desktop`, never `/usr/share/applications/foo.desktop`. Matching must use the same
//! unprefixed form throughout, or every desktop-file lookup silently misses.
//!
//! # Package facts pacman cannot give — the same permissive stub as dnf, for a different reason
//!
//! `assemble_installed_apps`'s `PackageFacts::is_removable` checks `essential`, `priority` and
//! `status`. Pacman's local database has no essential-package flag at all (the concept was
//! removed from pacman itself, unlike rpm's merely-omitted-from-this-app's-queryformat
//! `%{ARCH}`) and no priority levels, and every package under `/var/lib/pacman/local` is, by
//! construction, fully installed — there is no partial/half-installed on-disk state the way
//! dpkg's status file can show. So every pacman-sourced `PackageFacts` here reports
//! `essential: false`, `priority: "optional"` and `status: "install ok installed"` — the same
//! permissive defaults `cleanux-dnf` uses, for a genuinely different underlying reason. Nothing
//! is wrongly excluded from the list by these defaults; a future privileged uninstall action
//! keeps its own from-scratch guard, the same way apt's, snap's, Flatpak's and dnf's each
//! already do.
//!
//! # Two genuine improvements over the dnf precedent
//!
//! Pacman's `desc` format carries real data rpm's required queryformat deliberately omits:
//! `%REASON%` (`0` = explicitly installed, `1` = installed as a dependency) gives a real,
//! non-`None` `manually_installed` signal, and `%ARCH%` is a real field, letting
//! [`PackageFacts::architecture`] be populated for real instead of dnf's permanently-empty
//! value.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use cleanux_dpkg::{assemble_installed_apps, InstalledApp, PackageFacts};
use cleanux_procs::{DesktopEntry, DesktopIndex};

/// Where pacman keeps its local package database — one subdirectory per installed package,
/// each holding a `desc` and a `files` file.
pub const PACMAN_LOCAL_DB_DIR: &str = "/var/lib/pacman/local";

/// Where pacman installs system-wide `.desktop` files — the same FHS location apt/dnf use,
/// named for this crate rather than imported from elsewhere: only one of the three package
/// managers is ever actually present on a given machine.
const PACMAN_APPLICATIONS_DIR: &str = "/usr/share/applications";

const PACMAN_BINARY: &str = "/usr/bin/pacman";

/// The `usr/share/applications/` prefix as it appears inside a pacman `files` file — no
/// leading slash, since every path in that file is relative to `/`.
const DESKTOP_FILES_PREFIX: &str = "usr/share/applications/";

/// Whether this machine has `pacman`. Distinct from `cleanux_distro::pacman_available` (coarse
/// IA gating) and from `cleanux_updates::pacman_available` (that crate's own probe) — this one
/// answers the one question this crate's own scan actually depends on. The scan itself never
/// touches this binary; it only reads `PACMAN_LOCAL_DB_DIR` directly.
#[must_use]
pub fn pacman_available() -> bool {
    binary_available(Path::new(PACMAN_BINARY))
}

/// Whether a given binary path exists. Split out so tests can point at a temp directory
/// instead of asserting things about the machine running them — same shape as
/// `cleanux_dnf`/`cleanux_flatpak`/`cleanux_snap`/`cleanux_distro`'s own `binary_available`.
#[must_use]
pub fn binary_available(path: &Path) -> bool {
    path.is_file()
}

/// Scans `/usr/share/applications` and `/var/lib/pacman/local` for the pacman-installed
/// applications a user can remove.
///
/// Unprivileged and read-only: nothing here writes anything or requires root.
#[must_use]
pub fn scan_installed_apps() -> Vec<InstalledApp> {
    scan_installed_apps_at(
        Path::new(PACMAN_LOCAL_DB_DIR),
        Path::new(PACMAN_APPLICATIONS_DIR),
    )
}

/// The pure core `scan_installed_apps` wraps with the real system paths — the thing every
/// test actually calls, so no test ever touches the real `/var/lib/pacman/local` or
/// `/usr/share/applications`.
#[must_use]
pub fn scan_installed_apps_at(db_dir: &Path, apps_dir: &Path) -> Vec<InstalledApp> {
    let entries = list_system_desktop_entries(apps_dir);
    if entries.is_empty() {
        return Vec::new();
    }

    let (facts, manually_installed, desktop_owners) = read_local_db(db_dir);
    if desktop_owners.is_empty() {
        return Vec::new();
    }

    let owned_entries: Vec<(DesktopEntry, String)> = entries
        .into_iter()
        .filter_map(|entry| {
            let rel_path = format!("{DESKTOP_FILES_PREFIX}{}.desktop", entry.id);
            desktop_owners
                .get(&rel_path)
                .cloned()
                .map(|package| (entry, package))
        })
        .collect();

    if owned_entries.is_empty() {
        return Vec::new();
    }

    assemble_installed_apps(owned_entries, &facts, &manually_installed)
}

/// Every non-`NoDisplay` `.desktop` entry directly under `dir`. Duplicated from
/// `cleanux_dpkg::installed` (which does not export its own copy) and from `cleanux-dnf` (which
/// keeps the same duplicate) — see this module's docs for why each crate keeps its own
/// from-scratch reader rather than sharing one.
fn list_system_desktop_entries(dir: &Path) -> Vec<DesktopEntry> {
    let index = DesktopIndex::from_dirs(std::slice::from_ref(&dir.to_path_buf()));
    index
        .entries()
        .filter(|entry| !entry.no_display)
        .cloned()
        .collect()
}

/// Walks `db_dir`'s immediate subdirectories once (one per installed package, named
/// `<name>-<version>`, though the directory name itself is never parsed — everything needed
/// comes from `desc`), reading each pair's `desc` and `files` files to build: package name →
/// [`PackageFacts`], the set of manually-installed package names, and `.desktop` path (no
/// leading slash) → owning package name.
///
/// A subdirectory with no readable `desc` file, or a `desc` whose block is malformed enough
/// that [`parse_desc`] cannot find a `%NAME%`, is skipped rather than treated as an error —
/// pacman's own database is always internally consistent on a real system, but a test fixture
/// or a half-written package should not panic the scan.
fn read_local_db(
    db_dir: &Path,
) -> (
    HashMap<String, PackageFacts>,
    HashSet<String>,
    HashMap<String, String>,
) {
    let mut facts = HashMap::new();
    let mut manually_installed = HashSet::new();
    let mut desktop_owners = HashMap::new();

    let Ok(read_dir) = fs::read_dir(db_dir) else {
        return (facts, manually_installed, desktop_owners);
    };

    for entry in read_dir.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }

        let Ok(desc_contents) = fs::read_to_string(path.join("desc")) else {
            continue;
        };
        let Some((name, package_facts, is_manually_installed)) = parse_desc(&desc_contents) else {
            continue;
        };

        if is_manually_installed {
            manually_installed.insert(name.clone());
        }

        if let Ok(files_contents) = fs::read_to_string(path.join("files")) {
            for rel_path in parse_desktop_file_paths(&files_contents) {
                desktop_owners.insert(rel_path, name.clone());
            }
        }

        facts.insert(name, package_facts);
    }

    (facts, manually_installed, desktop_owners)
}

/// Parses one package's `desc` file into (name, facts, manually-installed).
///
/// Pacman's local-db format is `%FIELD%` on its own line, followed by one or more value lines,
/// then a blank line separating the next block — parsed here by scanning for `%FIELD%` marker
/// lines and collecting the non-blank lines that follow each one. Only the first value line of
/// a multi-line field (`%NAME%`, `%VERSION%`, `%SIZE%`, `%ARCH%`, `%REASON%`) is ever read;
/// none of those fields are legitimately multi-valued.
///
/// Returns `None` when no `%NAME%` block is found — a malformed or truncated `desc` file is
/// skipped by the caller rather than assembled into a half-populated app entry.
fn parse_desc(contents: &str) -> Option<(String, PackageFacts, bool)> {
    let mut name = None;
    let mut version = String::new();
    let mut size_bytes = 0u64;
    let mut architecture = String::new();
    // Absent %REASON% (should not happen on a real system — every package has one) is treated
    // as explicitly installed, the conservative choice: it never hides a real app.
    let mut manually_installed = true;

    let mut lines = contents.lines().peekable();
    while let Some(line) = lines.next() {
        if !(line.starts_with('%') && line.ends_with('%') && line.len() > 1) {
            continue;
        }
        let field = line;

        let mut first_value: Option<&str> = None;
        while let Some(&next) = lines.peek() {
            if next.is_empty() {
                break;
            }
            if first_value.is_none() {
                first_value = Some(next);
            }
            lines.next();
        }
        let value = first_value.unwrap_or("");

        match field {
            "%NAME%" => name = Some(value.to_string()),
            "%VERSION%" => version = value.to_string(),
            // Already bytes — pacman's %SIZE% needs no ×1024 conversion, same as dnf's
            // %{SIZE}.
            "%SIZE%" => size_bytes = value.trim().parse::<u64>().unwrap_or(0),
            "%ARCH%" => architecture = value.to_string(),
            "%REASON%" => manually_installed = value.trim() == "0",
            _ => {}
        }
    }

    let name = name?;
    let facts = PackageFacts {
        version,
        size_bytes,
        architecture,
        essential: false,
        priority: "optional".to_string(),
        status: "install ok installed".to_string(),
    };
    Some((name, facts, manually_installed))
}

/// Extracts every `.desktop` path listed under `usr/share/applications/` from one package's
/// `files` file contents (the `%FILES%` marker followed by one path per line, relative to `/`
/// — no leading slash). Paths outside that prefix, or not ending in `.desktop`, are ignored.
#[must_use]
fn parse_desktop_file_paths(contents: &str) -> Vec<String> {
    contents
        .lines()
        .skip_while(|line| *line != "%FILES%")
        .skip(1)
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .filter(|line| line.starts_with(DESKTOP_FILES_PREFIX) && line.ends_with(".desktop"))
        .map(str::to_string)
        .collect()
}
