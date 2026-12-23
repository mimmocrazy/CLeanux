//! The command the UI calls to find large, unreviewed files under a fixed set of user-content
//! folders — Downloads, Documents, Music, Pictures, Videos, Desktop.
//!
//! Unlike Phase 25A/25B, nothing here is checked against an installed-package list: these are
//! the user's own files, and the only signal this scan reports is size and age, never a
//! classification. Deletion goes through the same `delete_cleanup_items` command 25A/25B's
//! categories already use, via [`crate::cleanup::CleanupCategory::LargeFiles`].
//!
//! # Folder resolution and confinement
//!
//! Which real directory "Downloads" is depends on `~/.config/user-dirs.dirs` — the same file
//! GNOME/Nautilus reads, so a localised desktop's real folder names ("Scaricati", not
//! "Downloads") are still found. A folder absent from that file, or the file itself missing,
//! falls back to the English default name under `$HOME`. Either way, **a resolved folder is only
//! ever scanned if it canonicalizes to a real directory inside `$HOME`** — this scan's safety
//! boundary is confinement to `$HOME`, the same boundary `DevCache`/`LeftoverAppData` already
//! committed to. An XDG directory pointed somewhere else (a separate mounted disk, say) is
//! skipped entirely rather than followed there.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use cleanux_bigfiles::{scan_big_files, BigFileFolder, BigFileItem, ALL_FOLDERS};

use crate::blocking::try_blocking;
use crate::cleanup::{CleanupCategory, CleanupState};

fn home_directory() -> PathBuf {
    std::env::var("HOME").map_or_else(|_| PathBuf::from("/root"), PathBuf::from)
}

fn user_dirs_path() -> Option<PathBuf> {
    let base = std::env::var("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|_| std::env::var("HOME").map(|home| PathBuf::from(home).join(".config")))
        .ok()?;

    Some(base.join("user-dirs.dirs"))
}

fn parsed_user_dirs(home: &Path) -> HashMap<BigFileFolder, PathBuf> {
    let Some(path) = user_dirs_path() else {
        return HashMap::new();
    };
    let Ok(contents) = std::fs::read_to_string(path) else {
        return HashMap::new();
    };
    cleanux_bigfiles::parse_user_dirs(&contents, home)
}

/// Builds the list of roots this scan will actually walk: one entry per [`ALL_FOLDERS`] that
/// resolves to a real directory inside `home`, in the fallback order documented on this module.
fn resolve_roots(home: &Path) -> Vec<(BigFileFolder, PathBuf)> {
    let Ok(canonical_home) = home.canonicalize() else {
        return Vec::new();
    };

    let parsed = parsed_user_dirs(home);

    ALL_FOLDERS
        .into_iter()
        .filter_map(|folder| {
            let candidate = parsed
                .get(&folder)
                .cloned()
                .unwrap_or_else(|| home.join(cleanux_bigfiles::default_folder_name(folder)));

            let canonical = candidate.canonicalize().ok()?;
            if canonical == canonical_home || !canonical.starts_with(&canonical_home) {
                return None;
            }
            if !canonical.is_dir() {
                return None;
            }

            Some((folder, canonical))
        })
        .collect()
}

/// Checks Downloads, Documents, Music, Pictures, Videos and Desktop for files at or above
/// `min_size_bytes`, largest first, then records what it found as the snapshot
/// `delete_cleanup_items` validates `CleanupCategory::LargeFiles` deletions against.
///
/// Async, and like Phase 25A/25B's scans, never runs on mount: the "Large & Old Files" section
/// only scans when the user asks for it. `min_size_bytes` comes from the frontend's own
/// `preferences.big_files_min_size_bytes`, already clamped by [`crate::preferences`] on the way
/// in and out of disk — this command trusts nothing about that value beyond what a `u64` already
/// guarantees, since a hand-edited preferences file could still hand it something odd before
/// sanitisation ever runs. `try_blocking` rather than the old `blocking_or`: recording the
/// snapshot takes a lock that can be poisoned, and a walk that failed partway must never be
/// reported as "nothing found".
#[tauri::command]
pub async fn scan_large_files(
    state: tauri::State<'_, Arc<CleanupState>>,
    min_size_bytes: u64,
) -> Result<Vec<BigFileItem>, String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        let home = home_directory();
        let roots = resolve_roots(&home);
        let items = scan_big_files(&roots, &home, min_size_bytes);

        state.record(
            CleanupCategory::LargeFiles,
            items
                .iter()
                .map(|item| (item.path.clone(), item.size_bytes))
                .collect(),
        )?;

        Ok(items)
    })
    .await
}

// No unit tests in this file: `resolve_roots`/`scan_large_files` are thin, environment-dependent
// wiring around already-tested logic — real `$HOME`, a real (or absent) `~/.config/user-dirs.dirs`
// — the same reason `devcache.rs`'s `scan_dev_caches` and `leftovers.rs`'s
// `scan_leftover_app_data` carry no unit test either. `cleanux_bigfiles`'s own fixture tests cover
// the walk and the parser; the wiring is exercised by `tests/phase-25c/smoke-test-largefiles.md`.
