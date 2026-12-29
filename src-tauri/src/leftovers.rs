//! The command the UI calls to find Snap/Flatpak per-app home directories left behind after
//! the app itself was removed.
//!
//! Purely a scan — deletion goes through the same `delete_cleanup_items` command Phase 25A's
//! `DevCache` category already uses, via [`crate::cleanup::CleanupCategory::LeftoverAppData`],
//! since `~/snap/<name>` and `~/.var/app/<app-id>` are both fully user-owned regardless of
//! whether the underlying install was per-user or system-wide.
//!
//! # Graceful degradation
//!
//! Neither snapd's socket nor the `flatpak` binary is guaranteed to answer. A source that is
//! installed and does not answer is named in the report with none of its folders: see
//! [`cleanux_leftovers::scan`]. One that is not installed has no apps, which is an answer.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use cleanux_flatpak::{flatpak_available, list_installed_app_ids, Installation};
use cleanux_leftovers::{scan, LeftoverReport, LeftoverSource, Unread};
use cleanux_snap::{parse_snapd_snaps, query_snapd, snap_available, SNAPD_SOCKET_PATH};

use crate::blocking::try_blocking;
use crate::cleanup::{CleanupCategory, CleanupState};

fn home_directory() -> PathBuf {
    std::env::var("HOME").map_or_else(|_| PathBuf::from("/root"), PathBuf::from)
}

/// Every snap name snapd currently reports, active or disabled. Any revision at all means the
/// snap is still installed — filtering to "active only" would misreport a snap merely mid-
/// refresh as fully removed.
fn installed_snap_names() -> Result<HashSet<String>, String> {
    if !snap_available() {
        return Ok(HashSet::new());
    }
    let body = query_snapd(Path::new(SNAPD_SOCKET_PATH))?;
    let revisions = parse_snapd_snaps(&body)?;
    Ok(revisions
        .into_iter()
        .map(|revision| revision.name)
        .collect())
}

/// Every flatpak app ID currently installed, across both the `--user` and `--system`
/// installations: `~/.var/app` holds per-user data regardless of which scope the app itself
/// was installed into, so a leftover check needs an answer from both.
fn installed_flatpak_app_ids() -> Result<HashSet<String>, String> {
    if !flatpak_available() {
        return Ok(HashSet::new());
    }
    let mut ids = HashSet::new();
    for installation in [Installation::User, Installation::System] {
        ids.extend(list_installed_app_ids(installation)?);
    }
    Ok(ids)
}

/// The sources that cannot say what is installed right now. `scan_installed_apps` lists nothing
/// from these, and the list has to say so.
#[tauri::command]
pub async fn unread_app_sources() -> Result<Vec<Unread>, String> {
    try_blocking(|| {
        let failed = |source, names: Result<HashSet<String>, String>| {
            names.err().map(|reason| Unread { source, reason })
        };
        Ok([
            failed(LeftoverSource::Snap, installed_snap_names()),
            failed(LeftoverSource::Flatpak, installed_flatpak_app_ids()),
        ]
        .into_iter()
        .flatten()
        .collect())
    })
    .await
}

/// Checks `~/snap/` and `~/.var/app/` against what Snap/Flatpak currently report as installed,
/// then records what it found as the snapshot `delete_cleanup_items` validates
/// `CleanupCategory::LeftoverAppData` deletions against.
///
/// Async, and not folded into `scan_cleanup` or `scan_dev_caches`: this queries snapd's socket
/// and shells out to `flatpak list` twice, on top of the directory walk itself. Like Phase 25A's
/// dev-cache scan, it only runs when the "Residui App Disinstallate" section asks for it, never
/// as a side effect of opening the Cleaner tab. `try_blocking` rather than the old `blocking_or`:
/// recording the snapshot takes a lock that can be poisoned, and a scan that failed partway must
/// never be reported as "nothing found".
#[tauri::command]
pub async fn scan_leftover_app_data(
    state: tauri::State<'_, Arc<CleanupState>>,
) -> Result<LeftoverReport, String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        let home = home_directory();
        let report = scan(&home, installed_snap_names(), installed_flatpak_app_ids());

        state.record(
            CleanupCategory::LeftoverAppData,
            report
                .snap
                .iter()
                .chain(report.flatpak.iter())
                .map(|item| (item.path.clone(), item.size_bytes))
                .collect(),
        )?;

        Ok(report)
    })
    .await
}

// No unit tests in this file: it is thin wiring over the real `$HOME`, snapd's real socket and the
// real `flatpak`. What is decided from their answers is `cleanux_leftovers::scan`, covered by
// `tests/phase-25b/` and `tests/phase-76/leftovers_unread.rs`.
