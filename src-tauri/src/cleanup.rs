//! The commands the UI calls to scan and clear Phase 2's three cleanup categories:
//! user cache, Trash, and apt's archive cache.
//!
//! Cache and Trash are user-owned, so this module deletes them directly, unprivileged —
//! the same way [`crate::processes`] terminates the user's own processes without going
//! through the helper. The apt archive cache is root-owned, so that category alone is
//! routed through [`crate::helper`].

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use cleanux_cleanup::{
    scan_apt_archives, scan_cache, scan_dnf_cache, scan_pacman_cache, scan_trash, CleanupItem,
};
use serde::Serialize;

use crate::blocking::try_blocking;
use crate::helper;
use crate::paths::{confined_target, remove_item};

/// Where the helper is installed by the .deb package.
const HELPER_PATH: &str = "/usr/libexec/cleanux/cleanux-helper";

/// The categories this phase can scan and clear.
///
/// `DevCache` (Phase 25A) is one variant covering all three developer ecosystems, the same way
/// `Cache` already covers many unrelated application cache directories under one variant — the
/// ecosystem is a display grouping (`crate::devcache::DevCacheReport`), not a different
/// deletion mechanism. `LeftoverAppData` (Phase 25B) is the same story again: one variant for
/// both Snap and Flatpak leftovers, the source is a display grouping
/// (`crate::leftovers::LeftoverReport`), not a different deletion mechanism. `LargeFiles`
/// (Phase 25C) covers all six user-content folders under one variant too, for the same
/// reason: which folder a file came from (`crate::bigfiles::BigFileFolder`) is informational,
/// not a different deletion mechanism.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CleanupCategory {
    Cache,
    Trash,
    AptArchives,
    DevCache,
    LeftoverAppData,
    LargeFiles,
    DnfCache,
    PacmanCache,
}

/// Everything the UI needs to preview a cleanup: each category's items, listed
/// individually with an exact size, never a rolled-up total presented as the whole story.
#[derive(Debug, Serialize)]
pub struct CleanupReport {
    pub cache: Vec<CleanupItem>,
    pub trash: Vec<CleanupItem>,
    pub apt_archives: Vec<CleanupItem>,
    pub dnf_cache: Vec<CleanupItem>,
    pub pacman_cache: Vec<CleanupItem>,
}

/// Confines every deletion to what a scan actually put in front of the user.
///
/// One `Mutex<Option<BTreeMap<PathBuf, u64>>>` per [`CleanupCategory`], modeled directly on
/// `disk::DiskState`'s own `last: Mutex<Option<Scan>>`: `None` means "not scanned this
/// session" — deletion is refused outright — and `Some(empty map)` means "scanned, and it
/// found nothing," a state that also refuses deletion but for a different reason. Neither is
/// the same as "the frontend sent nothing," which was already rejected before this state is
/// ever consulted.
///
/// The value each path maps to is the size the scan measured it at (`CleanupItem::size_bytes`
/// and its three siblings' equivalent field). Phase 52 added this: `delete_confined`/
/// `delete_trash_in` used to re-walk each target with `paths::dir_size()` at delete time,
/// repeating a directory walk the scan had already done — real work, not just redundant
/// computation, on directories that can be gigabytes deep. Carrying the size forward from the
/// scan means a delete reports exactly what the user was shown, not a second, potentially
/// different, measurement of a filesystem that has had time to change underneath it.
///
/// A snapshot exists only backend-side. The frontend never sees it and never names one: a
/// delete request just carries a category and a list of paths, and this state independently
/// answers "did the last scan of that category actually find these." That is what closes the
/// gap a manipulated or buggy IPC call could otherwise use — asking to delete a path that was
/// never shown in any report. The existing `confined_target`/`delete_confined`/
/// `delete_trash_in` checks run unchanged underneath: they are what defeats a `..` or a
/// symlink, and this snapshot is a precondition in front of them, not a replacement.
///
/// **A snapshot is consumed atomically at validation time, not after the delete that follows
/// it.** The first cut of this design validated under the lock, released it, deleted, and only
/// then cleared the snapshot — a window in which a second concurrent delete could validate the
/// same still-present snapshot before the first one cleared it (a double-spend on one scan), and
/// a scan finishing in that same window could call `record()` only to have the first delete's
/// now-stale clear wipe it out from under the fresh result. [`CleanupState::take_validated`]
/// closes both: the slot is set to `None` inside the same critical section that validates the
/// request, before the lock is ever released, so a concurrent delete sees `None` immediately and
/// a concurrent `record()` can only ever land after that point, never be erased by it.
pub struct CleanupState {
    cache: Mutex<Option<BTreeMap<PathBuf, u64>>>,
    trash: Mutex<Option<BTreeMap<PathBuf, u64>>>,
    apt_archives: Mutex<Option<BTreeMap<PathBuf, u64>>>,
    dev_cache: Mutex<Option<BTreeMap<PathBuf, u64>>>,
    leftover_app_data: Mutex<Option<BTreeMap<PathBuf, u64>>>,
    large_files: Mutex<Option<BTreeMap<PathBuf, u64>>>,
    dnf_cache: Mutex<Option<BTreeMap<PathBuf, u64>>>,
    pacman_cache: Mutex<Option<BTreeMap<PathBuf, u64>>>,
}

impl CleanupState {
    pub fn new() -> Self {
        Self {
            cache: Mutex::new(None),
            trash: Mutex::new(None),
            apt_archives: Mutex::new(None),
            dev_cache: Mutex::new(None),
            leftover_app_data: Mutex::new(None),
            large_files: Mutex::new(None),
            dnf_cache: Mutex::new(None),
            pacman_cache: Mutex::new(None),
        }
    }

    fn slot(&self, category: CleanupCategory) -> &Mutex<Option<BTreeMap<PathBuf, u64>>> {
        match category {
            CleanupCategory::Cache => &self.cache,
            CleanupCategory::Trash => &self.trash,
            CleanupCategory::AptArchives => &self.apt_archives,
            CleanupCategory::DevCache => &self.dev_cache,
            CleanupCategory::LeftoverAppData => &self.leftover_app_data,
            CleanupCategory::LargeFiles => &self.large_files,
            CleanupCategory::DnfCache => &self.dnf_cache,
            CleanupCategory::PacmanCache => &self.pacman_cache,
        }
    }

    /// Replaces one category's snapshot with what a scan just found. Called once a scan has
    /// fully succeeded — a scan that fails partway must never reach this, or a report the user
    /// never saw would become deletable.
    pub fn record(
        &self,
        category: CleanupCategory,
        sized_paths: BTreeMap<PathBuf, u64>,
    ) -> Result<(), String> {
        let mut guard = self
            .slot(category)
            .lock()
            .map_err(|_| "the cleanup scan state could not be read".to_string())?;
        *guard = Some(sized_paths);
        Ok(())
    }

    /// Splits a delete request into what the last scan for `category` actually found — safe to
    /// hand to `delete_confined`/`delete_trash`/the helper — and how many requested paths were
    /// not part of it, **consuming that snapshot in the same lock hold** so the split and the
    /// consumption are one atomic step. No snapshot at all (nothing scanned yet, or a previous
    /// delete already took it) refuses every path and leaves the slot as it found it (already
    /// `None`).
    ///
    /// The lock is held for the whole of this method, from reading the snapshot to clearing it —
    /// not, as an earlier version of this code did, released after validation and reacquired
    /// separately once the delete's outcome was known. That earlier split left a window between
    /// "validated" and "cleared" in which a second concurrent delete could validate the same
    /// still-present snapshot before the first one cleared it, and a scan finishing in that same
    /// window could `record()` a fresh result only to have the first delete's now-stale clear
    /// erase it. Taking the snapshot here, before the caller ever touches the filesystem, closes
    /// both: a concurrent `take_validated` sees `None` immediately, and a concurrent `record()`
    /// can only ever land after this point — there is no later "invalidate" step left for it to
    /// race against. If deletion afterward fails outright or only partly succeeds, the snapshot
    /// is not restored: a fresh scan is required either way, exactly as if it had fully
    /// succeeded, per the same "never describe a filesystem that might already be wrong" rule
    /// [`record`](Self::record)'s own doc comment states for the scan side.
    fn take_validated(
        &self,
        category: CleanupCategory,
        requested: &[PathBuf],
    ) -> Result<(Vec<(PathBuf, u64)>, usize), String> {
        let mut guard = self
            .slot(category)
            .lock()
            .map_err(|_| "the cleanup scan state could not be read".to_string())?;
        let Some(snapshot) = guard.as_ref() else {
            return Ok((Vec::new(), requested.len()));
        };

        let mut allowed = Vec::new();
        let mut refused = 0usize;
        for path in requested {
            if let Some(&size) = snapshot.get(path) {
                allowed.push((path.clone(), size));
            } else {
                refused += 1;
            }
        }

        if !allowed.is_empty() {
            *guard = None;
        }

        Ok((allowed, refused))
    }
}

impl Default for CleanupState {
    fn default() -> Self {
        Self::new()
    }
}

fn home_directory() -> PathBuf {
    std::env::var("HOME").map_or_else(|_| PathBuf::from("/root"), PathBuf::from)
}

fn cache_root() -> PathBuf {
    std::env::var("XDG_CACHE_HOME").map_or_else(|_| home_directory().join(".cache"), PathBuf::from)
}

fn trash_root() -> PathBuf {
    std::env::var("XDG_DATA_HOME")
        .map_or_else(|_| home_directory().join(".local/share"), PathBuf::from)
        .join("Trash")
}

/// Scans all three categories against the real filesystem, and records what each one found
/// as the snapshot `delete_cleanup_items` will later validate against.
///
/// Async because it walks three directory trees: on the main thread that is the window not
/// repainting for as long as `~/.cache` takes to measure. `try_blocking` rather than the old
/// `blocking_or`: recording a snapshot means taking a lock that can be poisoned, so this scan
/// now has a real failure mode it must report rather than paper over as "nothing found" — the
/// same reason a scan that could not finish must never look like a scan that finished clean.
#[tauri::command]
pub async fn scan_cleanup(
    state: tauri::State<'_, Arc<CleanupState>>,
) -> Result<CleanupReport, String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        let report = CleanupReport {
            cache: scan_cache(&cache_root()),
            trash: scan_trash(&trash_root()),
            apt_archives: scan_apt_archives(Path::new(cleanux_protocol::APT_ARCHIVES_ROOT)),
            dnf_cache: scan_dnf_cache(Path::new(cleanux_protocol::DNF_CACHE_ROOT)),
            pacman_cache: scan_pacman_cache(Path::new(cleanux_protocol::PACMAN_CACHE_ROOT)),
        };

        state.record(
            CleanupCategory::Cache,
            report
                .cache
                .iter()
                .map(|item| (item.path.clone(), item.size_bytes))
                .collect(),
        )?;
        state.record(
            CleanupCategory::Trash,
            report
                .trash
                .iter()
                .map(|item| (item.path.clone(), item.size_bytes))
                .collect(),
        )?;
        state.record(
            CleanupCategory::AptArchives,
            report
                .apt_archives
                .iter()
                .map(|item| (item.path.clone(), item.size_bytes))
                .collect(),
        )?;
        state.record(
            CleanupCategory::DnfCache,
            report
                .dnf_cache
                .iter()
                .map(|item| (item.path.clone(), item.size_bytes))
                .collect(),
        )?;
        state.record(
            CleanupCategory::PacmanCache,
            report
                .pacman_cache
                .iter()
                .map(|item| (item.path.clone(), item.size_bytes))
                .collect(),
        )?;

        Ok(report)
    })
    .await
}

/// Deletes the given paths from one category, after confirming each one was actually part of
/// that category's last scan **and** independently confirming it really sits inside the
/// category's root.
///
/// Two checks, in that order, and neither trusts the caller: the paths come from a scan the
/// frontend already did, but this app's own rule is that nothing trusts the caller — this app
/// is unprivileged, but a confused deputy deleting a file the user never reviewed is still a
/// real failure mode. The snapshot check ([`CleanupState::take_validated`]) is what stops a
/// request naming a path outside any report ever shown — and consumes that snapshot right there,
/// before anything below it ever touches the filesystem; `confined_target`/`delete_confined`/
/// `delete_trash_in` underneath are what stop a `..` or a symlink even within a path that was
/// scanned.
/// Async for two reasons: the deletions themselves, and the apt-archives branch, which waits for
/// the polkit password dialog. On the main thread the window would be frozen for as long as the
/// dialog is on screen — the worst freeze in the app before Phase 20.
#[tauri::command]
pub async fn delete_cleanup_items(
    state: tauri::State<'_, Arc<CleanupState>>,
    category: CleanupCategory,
    paths: Vec<PathBuf>,
) -> Result<String, String> {
    if paths.is_empty() {
        return Err("no items were selected".to_string());
    }

    let state = Arc::clone(&state);

    try_blocking(move || delete_validated(&state, category, paths)).await
}

/// The body of [`delete_cleanup_items`], with the state as a plain reference rather than a
/// `tauri::State`.
///
/// Split out for the same reason `disk::delete_entries` is: so
/// `tests/phase-41/cleanup_snapshot.rs` can exercise the snapshot-validation boundary directly,
/// without going through Tauri's async command machinery. Production code goes through
/// `delete_cleanup_items`, which does nothing more than unwrap the `tauri::State` and hand off to
/// this.
fn delete_validated(
    state: &CleanupState,
    category: CleanupCategory,
    paths: Vec<PathBuf>,
) -> Result<String, String> {
    // Consumes the snapshot right here, atomically with validating it — see
    // `CleanupState::take_validated`'s own doc comment. Nothing below this line reads or clears
    // the snapshot again: whether the deletion that follows fully succeeds, partly succeeds, or
    // fails outright, the snapshot is already gone, and a fresh scan is required regardless.
    let (allowed, refused) = state.take_validated(category, &paths)?;

    if allowed.is_empty() {
        return Err(
            "nothing was deleted: none of the selected items are part of this category's last \
             scan — scan again before deleting"
                .to_string(),
        );
    }

    let outcome = match category {
        CleanupCategory::Cache => delete_confined(&allowed, &cache_root()),
        CleanupCategory::Trash => delete_trash(&allowed),
        CleanupCategory::AptArchives => helper::delete_apt_archives_via_helper(
            HELPER_PATH,
            allowed.into_iter().map(|(path, _)| path).collect(),
        ),
        CleanupCategory::DnfCache => helper::delete_dnf_cache_via_helper(
            HELPER_PATH,
            allowed.into_iter().map(|(path, _)| path).collect(),
        ),
        CleanupCategory::PacmanCache => helper::delete_pacman_cache_via_helper(
            HELPER_PATH,
            allowed.into_iter().map(|(path, _)| path).collect(),
        ),
        // Project node_modules/target/.venv and the global caches all live under $HOME —
        // user-owned, same as Cache and Trash, so no privileged helper is involved. Reuses
        // delete_confined exactly as-is, with $HOME as the confinement root instead of
        // cache_root(): confined_target() only requires the target's parent to resolve inside
        // the root, so the deeper nesting of dev-cache paths needs no special handling.
        CleanupCategory::DevCache => delete_confined(&allowed, &home_directory()),
        // ~/snap/<name> and ~/.var/app/<app-id> are both user-owned regardless of whether the
        // underlying Snap/Flatpak install is per-user or system-wide (see
        // crate::leftovers). Same confinement root and same delete_confined call as DevCache.
        CleanupCategory::LeftoverAppData => delete_confined(&allowed, &home_directory()),
        // Downloads/Documents/Music/Pictures/Videos/Desktop are all user-owned folders under
        // $HOME (see crate::bigfiles). Same confinement root and same delete_confined call —
        // the only difference from DevCache/LeftoverAppData is that a target here is always a
        // plain file, which delete_confined already handles as-is.
        CleanupCategory::LargeFiles => delete_confined(&allowed, &home_directory()),
    };

    outcome.map(|message| {
        if refused > 0 {
            format!("{message}. {refused} item(s) were refused: not part of the last scan.")
        } else {
            message
        }
    })
}

/// Deletes each path directly, refusing any that does not resolve inside `root`. The size
/// reported for each deletion is the one the scan recorded for it — see [`CleanupState`]'s own
/// doc comment for why this no longer re-measures the target on disk.
fn delete_confined(paths: &[(PathBuf, u64)], root: &Path) -> Result<String, String> {
    let canonical_root = root
        .canonicalize()
        .map_err(|e| format!("{} is not accessible: {e}", root.display()))?;

    let mut count = 0usize;
    let mut bytes_freed = 0u64;

    for (path, size) in paths {
        let Some(target) = confined_target(path, &canonical_root) else {
            continue;
        };

        if remove_item(&target).is_ok() {
            count += 1;
            bytes_freed += size;
        }
    }

    if count == 0 {
        return Err("nothing was deleted".to_string());
    }

    Ok(format!(
        "Deleted {count} item(s), freeing {bytes_freed} bytes"
    ))
}

/// Trash needs its own deletion path: removing an item means removing both the file under
/// `files/` and its matching `info/<name>.trashinfo`, so no orphaned metadata is left
/// behind pointing at a file that no longer exists.
fn delete_trash(paths: &[(PathBuf, u64)]) -> Result<String, String> {
    delete_trash_in(&trash_root(), paths)
}

/// The body of [`delete_trash`], with the Trash directory as a parameter.
///
/// A parameter for the same reason the helper's `/proc` root is one: so the boundary can be
/// tested against a temporary tree instead of the developer's own Trash. The only caller
/// passes [`trash_root`].
fn delete_trash_in(root: &Path, paths: &[(PathBuf, u64)]) -> Result<String, String> {
    let files_root = root.join("files");
    let canonical_files_root = files_root
        .canonicalize()
        .map_err(|e| format!("{} is not accessible: {e}", files_root.display()))?;

    let mut count = 0usize;
    let mut bytes_freed = 0u64;

    for (path, size) in paths {
        let Some(target) = confined_target(path, &canonical_files_root) else {
            continue;
        };

        if remove_item(&target).is_ok() {
            count += 1;
            bytes_freed += size;

            // The name under `files/`, which is what `info/` is keyed by. Reading it from a
            // resolved symlink target would look up the wrong `.trashinfo` and leave the real
            // one behind, pointing at a file that no longer exists.
            if let Some(name) = target.file_name() {
                let info_path = root
                    .join("info")
                    .join(format!("{}.trashinfo", name.to_string_lossy()));
                let _ = std::fs::remove_file(info_path);
            }
        }
    }

    if count == 0 {
        return Err("nothing was deleted".to_string());
    }

    Ok(format!(
        "Deleted {count} item(s), freeing {bytes_freed} bytes"
    ))
}

#[cfg(test)]
#[path = "../../tests/phase-7/cleanup_boundaries.rs"]
mod cleanup_boundaries;

#[cfg(test)]
#[path = "../../tests/phase-25a/devcache_delete.rs"]
mod devcache_delete;

#[cfg(test)]
#[path = "../../tests/phase-25b/leftovers_delete.rs"]
mod leftovers_delete;

#[cfg(test)]
#[path = "../../tests/phase-25c/bigfiles_delete.rs"]
mod bigfiles_delete;

#[cfg(test)]
#[path = "../../tests/phase-41/cleanup_snapshot.rs"]
mod cleanup_snapshot;

#[cfg(test)]
#[path = "../../tests/phase-52/cleanup_state_carries_size.rs"]
mod cleanup_state_carries_size;
