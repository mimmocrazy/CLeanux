//! The commands the UI calls to find and purge orphaned package configuration.
//!
//! Scanning is unprivileged: dpkg's status database and its `info/` directory are both
//! world-readable, so this module reads them directly — the same way [`crate::processes`]
//! reads `/proc` and [`crate::cleanup`] reads `~/.cache` without any prompt.
//!
//! Purging is not. Rewriting dpkg's database and running each package's `postrm` script are
//! root operations, so that single step is routed through [`crate::helper`] and the helper
//! re-verifies every package's state before dpkg is invoked.

use std::path::Path;

use cleanux_dpkg::{scan_residual_packages, ResidualPackage, DPKG_INFO_DIR, DPKG_STATUS_PATH};

use crate::blocking::try_blocking;
use crate::helper;

/// Where the helper is installed by the .deb package.
const HELPER_PATH: &str = "/usr/libexec/cleanux/cleanux-helper";

/// Lists every package dpkg still holds in `deinstall ok config-files` state.
///
/// Reads the real database, never modifies it. Scanning is safe to run at any time and
/// asks for no authentication.
///
/// Async because it reads dpkg's status database and stats every file each package left behind —
/// thousands of files on a long-lived install.
///
/// [`scan_residual_packages`] itself treats an unreadable status database as an empty list —
/// correct for a library whose contract is "the residual packages this database names," and
/// pinned by `cleanux-dpkg`'s own tests. That leaves this command with no way to tell "dpkg
/// says there is nothing residual" from "the database could not be read at all," so it opens
/// the status path first — see [`crate::disk::list_filesystems_at`] for why this has to be an
/// actual `open()` rather than a `metadata()`/`stat()` check, and the same honest-degradation
/// caveat about the check-then-read race.
///
/// Split out from the `#[tauri::command]` wrapper, with the paths as parameters, so
/// `tests/phase-42/disk_dpkg_honest_failures.rs` can point it at a temporary status file
/// instead of the real `/var/lib/dpkg/status`.
pub fn scan_residual_configs_at(
    status_path: &Path,
    info_dir: &Path,
) -> Result<Vec<ResidualPackage>, String> {
    std::fs::File::open(status_path)
        .map_err(|error| format!("could not read {}: {error}", status_path.display()))?;

    Ok(scan_residual_packages(status_path, info_dir))
}

#[tauri::command]
pub async fn scan_residual_configs() -> Result<Vec<ResidualPackage>, String> {
    try_blocking(|| scan_residual_configs_at(Path::new(DPKG_STATUS_PATH), Path::new(DPKG_INFO_DIR)))
        .await
}

/// Purges exactly the packages the user reviewed and confirmed.
///
/// The selectors come from a scan the frontend already did. Nothing here trusts that: the
/// helper re-reads dpkg's status database and refuses anything that is not currently
/// awaiting purge. This command's own check is the cheaper first line — an empty selection
/// must be an explicit refusal, never a silent success.
/// Async because the helper call waits for the polkit dialog and then for dpkg itself.
#[tauri::command]
pub async fn purge_residual_configs(selectors: Vec<String>) -> Result<String, String> {
    if selectors.is_empty() {
        return Err("no packages were selected".to_string());
    }

    try_blocking(move || helper::purge_packages_via_helper(HELPER_PATH, selectors)).await
}
