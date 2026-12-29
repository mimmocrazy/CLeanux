//! Finding Snap/Flatpak per-app home directories left behind after the app itself is gone.
//!
//! When a Snap or Flatpak application is removed, its per-app data directory —
//! `~/snap/<name>/` or `~/.var/app/<app-id>/` — is never cleaned up by the package manager.
//! Nothing in a stock desktop surfaces this either.
//!
//! This is a narrower, and deliberately much safer, problem than `cleanux-devcache`'s. A
//! developer build directory is found by walking an unbounded tree and recognising a marker
//! by name; a leftover here is found by listing exactly two fixed directories and checking
//! each entry's name against what Snap/Flatpak *currently* report as installed — a real,
//! canonical identifier, the same class of certainty Phase 3's dpkg-status match already has.
//! There is no walking, no marker recognition, no exclusion list: the confinement to
//! `~/snap/` and `~/.var/app/` and nothing else *is* the safety boundary.
//!
//! This crate does no Snap/Flatpak querying itself. Composing the installed-name set is the
//! caller's job (`src-tauri/src/leftovers.rs`), keeping every function here a pure, trivially
//! fixture-testable `(home, installed set) -> items` — no real `snap`/`flatpak` binary
//! involved in this crate's own tests.
//!
//! Nothing here needs elevated privilege: every path this crate ever reports lives under the
//! calling user's own `$HOME`, the same posture `cleanux-cleanup` and `cleanux-devcache`
//! document for their own targets.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use cleanux_concurrency::fan_out;
use serde::Serialize;

/// How many surviving candidates are sized at once. Each candidate's own walk is already
/// depth-capped ([`DIR_SIZE_MAX_DEPTH`]), so this bounds thread count, not walk depth.
const MAX_CONCURRENT_SIZES: usize = 64;

/// Which uninstall left this directory behind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LeftoverSource {
    Snap,
    Flatpak,
}

/// One per-app home directory whose app is no longer installed.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LeftoverItem {
    pub source: LeftoverSource,
    /// The identifier checked against the installed set: a snap name, or a flatpak app ID.
    /// Also the directory's own name — `scan_snap_leftovers`/`scan_flatpak_leftovers` never
    /// report anything else.
    pub name: String,
    /// Path relative to `$HOME`, `~/`-prefixed, e.g. `~/snap/discord` or
    /// `~/.var/app/org.videolan.VLC`. The exact path that would be deleted.
    pub path: PathBuf,
    pub size_bytes: u64,
    /// The directory's own modification time, seconds since the Unix epoch. `None` when the
    /// platform could not report one — never a reason to hide the item, only to omit the
    /// detail.
    pub modified_unix: Option<i64>,
}

/// A source that could not say what is installed, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Unread {
    pub source: LeftoverSource,
    pub reason: String,
}

/// Every leftover found, grouped by source, and the sources that could not be checked.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LeftoverReport {
    pub snap: Vec<LeftoverItem>,
    pub flatpak: Vec<LeftoverItem>,
    pub unread: Vec<Unread>,
}

/// Compares both folders with what each source says is installed.
///
/// A folder is a leftover only when its source **answered** and did not name it. A source that
/// failed is reported in `unread` with none of its folders: an unanswered question read as
/// "nothing is installed" would offer the data of every installed app for deletion.
#[must_use]
pub fn scan(
    home: &Path,
    snaps: Result<HashSet<String>, String>,
    flatpaks: Result<HashSet<String>, String>,
) -> LeftoverReport {
    let mut unread = Vec::new();
    let mut answered = |source, names: Result<HashSet<String>, String>| {
        names
            .map_err(|reason| unread.push(Unread { source, reason }))
            .ok()
    };
    let snaps = answered(LeftoverSource::Snap, snaps);
    let flatpaks = answered(LeftoverSource::Flatpak, flatpaks);
    LeftoverReport {
        snap: snaps.map_or_else(Vec::new, |names| scan_snap_leftovers(home, &names)),
        flatpak: flatpaks.map_or_else(Vec::new, |ids| scan_flatpak_leftovers(home, &ids)),
        unread,
    }
}

/// Leftover `~/snap/<name>/` directories: every immediate child of `home/snap` whose name is
/// absent from `installed_names`.
///
/// Callers should compose `installed_names` from every revision snapd currently reports (any
/// revision at all, active or disabled, means the snap is still installed) — not from a
/// filtered "active only" subset, which would misreport a snap merely mid-refresh as gone.
#[must_use]
pub fn scan_snap_leftovers(home: &Path, installed_names: &HashSet<String>) -> Vec<LeftoverItem> {
    scan_leftovers(&home.join("snap"), LeftoverSource::Snap, installed_names)
}

/// Leftover `~/.var/app/<app-id>/` directories: every immediate child of `home/.var/app` whose
/// name is absent from `installed_app_ids`.
///
/// Callers should union the `--user` and `--system` installed-app-ID sets: `~/.var/app` holds
/// per-user data regardless of which installation scope the app itself was installed into.
#[must_use]
pub fn scan_flatpak_leftovers(
    home: &Path,
    installed_app_ids: &HashSet<String>,
) -> Vec<LeftoverItem> {
    scan_leftovers(
        &home.join(".var").join("app"),
        LeftoverSource::Flatpak,
        installed_app_ids,
    )
}

/// Shared by both public scans: list `root`'s immediate directory children, keep only the
/// names absent from `installed`, size and report each.
///
/// Non-directory entries and entries that cannot be read are skipped rather than reported —
/// `~/snap/README`, for instance, is a plain file snapd itself sometimes drops, never a
/// per-app directory. [`std::fs::DirEntry::file_type`] reports a symlink's own type without
/// dereferencing it, so a symlink is never mistaken for a real per-app directory either,
/// matching `cleanux-devcache`'s own guard against following symlinks.
fn scan_leftovers(
    root: &Path,
    source: LeftoverSource,
    installed: &HashSet<String>,
) -> Vec<LeftoverItem> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };

    let candidates: Vec<(PathBuf, String)> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|file_type| file_type.is_dir()))
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            if installed.contains(&name) {
                return None;
            }
            Some((entry.path(), name))
        })
        .collect();

    let mut items: Vec<LeftoverItem> =
        fan_out(&candidates, MAX_CONCURRENT_SIZES, |(path, name)| {
            LeftoverItem {
                source,
                name: name.clone(),
                size_bytes: dir_size(path),
                modified_unix: modified_unix(path),
                path: path.clone(),
            }
        });

    items.sort_by_key(|item| std::cmp::Reverse(item.size_bytes));
    items
}

fn modified_unix(path: &Path) -> Option<i64> {
    let modified = std::fs::symlink_metadata(path).ok()?.modified().ok()?;
    let secs = modified
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    i64::try_from(secs).ok()
}

/// The deepest a walk descends before giving up on that branch — same bound and same reason
/// as `cleanux-bigfiles::scan_big_files`'s `MAX_DEPTH`: an iterative walk degrades to an
/// undercount past this depth instead of risking a stack overflow on a symlink cycle or a
/// pathologically deep tree.
const DIR_SIZE_MAX_DEPTH: usize = 12;

/// Iterative, symlink-safe: a symlink's own size counts, its target's does not (`DirEntry::
/// metadata` never follows a symlink). Guards specifically against `~/snap/<name>/current`, a
/// real symlink to a revision number — without this, its target's contents would be counted
/// twice, once through the numbered revision directory and once through `current`.
fn dir_size(path: &Path) -> u64 {
    let Ok(root_meta) = std::fs::symlink_metadata(path) else {
        return 0;
    };

    if !root_meta.is_dir() {
        return root_meta.len();
    }

    let mut total = 0u64;
    let mut stack: Vec<(PathBuf, usize)> = vec![(path.to_path_buf(), 0)];

    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };

        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else {
                continue;
            };

            if meta.is_dir() {
                if depth < DIR_SIZE_MAX_DEPTH {
                    stack.push((entry.path(), depth + 1));
                }
                continue;
            }

            total += meta.len();
        }
    }

    total
}
