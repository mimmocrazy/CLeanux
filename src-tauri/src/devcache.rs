//! The command the UI calls to find forgotten Node.js/Rust/Python build and cache directories
//! under `$HOME`.
//!
//! Purely a scan — deletion goes through the same `delete_cleanup_items` command Phase 2's
//! categories already use, via [`crate::cleanup::CleanupCategory::DevCache`], since every
//! target here is user-owned and the confinement/removal logic
//! (`crate::paths::{confined_target, remove_item}`) does not care which category asked for it.

use std::path::PathBuf;
use std::sync::Arc;

use cleanux_devcache::{
    scan_global_caches, scan_projects, DevCacheItem, DevEcosystem, ScanOptions,
};
use serde::Serialize;

use crate::blocking::try_blocking;
use crate::cleanup::{CleanupCategory, CleanupState};

/// Every item this phase can find, grouped by ecosystem — the shape the "Ambienti di Sviluppo"
/// section renders directly, one card per field.
#[derive(Debug, Serialize)]
pub struct DevCacheReport {
    pub rust: Vec<DevCacheItem>,
    pub node: Vec<DevCacheItem>,
    pub python: Vec<DevCacheItem>,
}

impl DevCacheReport {
    fn empty() -> Self {
        Self {
            rust: Vec::new(),
            node: Vec::new(),
            python: Vec::new(),
        }
    }

    fn from_items(items: Vec<DevCacheItem>) -> Self {
        let mut report = Self::empty();
        for item in items {
            match item.ecosystem {
                DevEcosystem::Rust => report.rust.push(item),
                DevEcosystem::Node => report.node.push(item),
                DevEcosystem::Python => report.python.push(item),
            }
        }
        // Project items arrive already size-sorted; the global cache for each ecosystem is
        // appended afterwards regardless of its size. Re-sorting each group keeps "largest
        // first" true within a card, matching every other scan result in the app.
        for group in [&mut report.rust, &mut report.node, &mut report.python] {
            group.sort_by_key(|item| std::cmp::Reverse(item.size_bytes));
        }
        report
    }
}

fn home_directory() -> PathBuf {
    std::env::var("HOME").map_or_else(|_| PathBuf::from("/root"), PathBuf::from)
}

/// Walks `$HOME` for project-level build/cache directories and checks the three global caches,
/// then records what it found as the snapshot `delete_cleanup_items` validates
/// `CleanupCategory::DevCache` deletions against.
///
/// Async, and not folded into `scan_cleanup`: unlike Cache/Trash/apt-archives (a single
/// `read_dir` each), this walks the whole home directory tree. Bounded by
/// [`cleanux_devcache::ScanOptions`]'s max depth and by marker-stop, but still the slowest scan
/// in the app by a wide margin — it only runs when the "Ambienti di Sviluppo" section asks for
/// it, never as a side effect of opening the Cleaner tab. `try_blocking` rather than the old
/// `blocking_or`: recording the snapshot takes a lock that can be poisoned, and a walk that
/// failed partway must never be reported as "nothing found".
#[tauri::command]
pub async fn scan_dev_caches(
    state: tauri::State<'_, Arc<CleanupState>>,
) -> Result<DevCacheReport, String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        let home = home_directory();
        let mut items = scan_projects(&home, ScanOptions::default());
        items.extend(scan_global_caches(&home));
        let report = DevCacheReport::from_items(items);

        state.record(
            CleanupCategory::DevCache,
            report
                .rust
                .iter()
                .chain(report.node.iter())
                .chain(report.python.iter())
                .map(|item| (item.path.clone(), item.size_bytes))
                .collect(),
        )?;

        Ok(report)
    })
    .await
}

#[cfg(test)]
#[path = "../../tests/phase-25a/devcache_report.rs"]
mod devcache_report;
