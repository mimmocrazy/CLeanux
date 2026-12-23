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
//! Neither snapd's socket nor the `flatpak` binary is guaranteed to be reachable. Matching
//! `packages.rs`'s own posture, a source that cannot be queried is reported as an empty group
//! rather than guessed in either direction — never "so everything under `~/snap` is a
//! leftover," and never "so nothing is."

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use cleanux_flatpak::{flatpak_available, list_installed_app_ids, Installation};
use cleanux_leftovers::{scan_flatpak_leftovers, scan_snap_leftovers, LeftoverItem};
use cleanux_snap::{parse_snapd_snaps, query_snapd, snap_available, SNAPD_SOCKET_PATH};
use serde::Serialize;

use crate::blocking::try_blocking;
use crate::cleanup::{CleanupCategory, CleanupState};

/// Every leftover this phase can find, grouped by source — the shape the "Residui App
/// Disinstallate" section renders directly, one card per field.
#[derive(Debug, Serialize)]
pub struct LeftoverReport {
    pub snap: Vec<LeftoverItem>,
    pub flatpak: Vec<LeftoverItem>,
}

fn home_directory() -> PathBuf {
    std::env::var("HOME").map_or_else(|_| PathBuf::from("/root"), PathBuf::from)
}

/// Every snap name snapd currently reports, active or disabled. Any revision at all means the
/// snap is still installed — filtering to "active only" would misreport a snap merely mid-
/// refresh as fully removed. Empty (never an error) if snapd is unreachable, since that source
/// simply cannot be scanned this time.
fn installed_snap_names() -> HashSet<String> {
    if !snap_available() {
        return HashSet::new();
    }

    let Ok(body) = query_snapd(Path::new(SNAPD_SOCKET_PATH)) else {
        return HashSet::new();
    };
    let Ok(revisions) = parse_snapd_snaps(&body) else {
        return HashSet::new();
    };

    revisions
        .into_iter()
        .map(|revision| revision.name)
        .collect()
}

/// Every flatpak app ID currently installed, across both the `--user` and `--system`
/// installations: `~/.var/app` holds per-user data regardless of which scope the app itself
/// was installed into, so a leftover check must union both.
fn installed_flatpak_app_ids() -> HashSet<String> {
    if !flatpak_available() {
        return HashSet::new();
    }

    let mut ids = HashSet::new();
    for installation in [Installation::User, Installation::System] {
        if let Ok(found) = list_installed_app_ids(installation) {
            ids.extend(found);
        }
    }
    ids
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
        let report = LeftoverReport {
            snap: scan_snap_leftovers(&home, &installed_snap_names()),
            flatpak: scan_flatpak_leftovers(&home, &installed_flatpak_app_ids()),
        };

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

// No unit tests in this file: `LeftoverReport` has no shaping logic of its own (unlike
// `DevCacheReport::from_items`, it is a direct two-field passthrough), and the rest of this
// module is thin, environment-dependent wiring — real `$HOME`, snapd's real socket, the real
// `flatpak` binary — the same reason `devcache.rs`'s own `scan_dev_caches` carries no unit
// test either. The logic underneath is already covered: `cleanux-leftovers`'s fixture tests
// for the scan itself, `cleanux-flatpak`'s and `cleanux-snap`'s own tests for parsing each
// source's installed set. The wiring is exercised by
// `tests/phase-25b/smoke-test-leftovers.md`.
