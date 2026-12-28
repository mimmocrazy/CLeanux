//! The commands the UI calls to audit and clean Flatpak and Snap.
//!
//! Scanning is unprivileged in both cases: snapd's socket answers read queries to any local
//! user, and listing flatpak refs needs no authentication. Only two things need root — the
//! actual removal of a snap revision, and cleaning the *system* Flatpak installation — and
//! each goes through [`crate::helper`], which does not trust anything decided here.
//!
//! The Flatpak **user** installation never involves the helper at all. It is the user's own
//! directory, so cleaning it asks for nothing.
//!
//! # Graceful degradation
//!
//! Neither binary is guaranteed to exist. Phases 1–3 could assume `/proc` and dpkg; this one
//! cannot. [`package_managers_available`] is the first thing the UI calls, and a missing
//! binary produces a "not installed" badge rather than an error.

use std::path::Path;

use cleanux_brew::{Brew, CleanupPreview, CleanupReport};
use cleanux_distro::{dnf_available, pacman_available};
use cleanux_dpkg::dpkg_available;
use cleanux_flatpak::{flatpak_available, scan_unused, uninstall_unused_user, FlatpakReport};
use cleanux_snap::{
    disabled_revisions, parse_snapd_snaps, query_snapd, snap_available, SnapRevision,
    SNAPD_SOCKET_PATH,
};
use cleanux_updates::system_image::system_image_available;
use serde::Serialize;

use crate::blocking::{blocking_or, try_blocking};
use crate::helper;
use crate::updates::homebrew;

/// Which package managers this machine actually has.
///
/// `dnf` and `pacman` are binary-existence probes only — included here from Phase 45 onward
/// so the frontend has one place to ask "what's on this machine" for every manager, following
/// the exact `flatpak`/`snap` shape above. Phase 46 gave dnf a real listing scan behind its
/// probe, and Phase 47 a real privileged uninstall; Phase 48 gives pacman the same listing
/// scan (Phase 49 will add its privileged actions). `dpkg` joins them in Phase 46: apt/dpkg
/// was assumed present unconditionally until a second installed-apps backend (dnf) existed to
/// make that assumption visible — see `InstalledAppsCard`'s onMount gating in
/// `PackagesView.svelte`.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct ManagerAvailability {
    pub flatpak: bool,
    pub snap: bool,
    pub dnf: bool,
    pub pacman: bool,
    pub dpkg: bool,
    /// Silverblue or Bluefin: the system is one image, and dnf does not manage it.
    pub system_image: bool,
    pub brew: bool,
}

/// Everything the snap scan found, plus what it adds up to.
#[derive(Debug, Clone, Serialize)]
pub struct SnapReport {
    /// Revisions on disk but not in use, each shown individually.
    pub revisions: Vec<SnapRevision>,
    /// What snapd reports those revisions occupy.
    ///
    /// Reported as what snapd says, not as a promise about free space: a revision's file
    /// may still be hardlinked into snapd's root-only download cache, which snapd prunes on
    /// its own schedule. The UI says so next to this number.
    pub total_bytes: u64,
}

/// Reports which package managers are installed, so the UI can say so instead of failing.
///
/// Async because looking for a binary means walking `$PATH`, and this is one of the first calls
/// the Packages tab makes.
#[tauri::command]
pub async fn package_managers_available() -> ManagerAvailability {
    // "Neither is installed" is the honest answer to a probe that did not come back: it is the
    // same thing the UI shows for a machine without them, a "not installed" badge and no scan.
    let unknown = ManagerAvailability {
        flatpak: false,
        snap: false,
        dnf: false,
        pacman: false,
        dpkg: false,
        system_image: false,
        brew: false,
    };

    blocking_or(unknown, || ManagerAvailability {
        flatpak: flatpak_available(),
        snap: snap_available(),
        dnf: dnf_available(),
        pacman: pacman_available(),
        dpkg: dpkg_available(),
        system_image: system_image_available(),
        brew: Brew::find().is_some(),
    })
    .await
}

/// Lists snap revisions that are installed but no longer active.
///
/// Reads snapd's REST socket. Never modifies anything, needs no authentication, and is safe
/// to run at any time.
/// Async because it opens snapd's socket and waits for its answer.
#[tauri::command]
pub async fn scan_snap_revisions() -> Result<SnapReport, String> {
    try_blocking(|| {
        if !snap_available() {
            return Err("snap is not installed on this system".to_string());
        }

        let body = query_snapd(Path::new(SNAPD_SOCKET_PATH))?;
        let revisions = disabled_revisions(&parse_snapd_snaps(&body)?);
        let total_bytes = cleanux_snap::total_size(&revisions);

        Ok(SnapReport {
            revisions,
            total_bytes,
        })
    })
    .await
}

/// Lists Flatpak runtimes no installed application still needs, in both installations.
///
/// The unused set comes from flatpak itself rather than being recomputed here: `flatpak
/// list --app-runtime=REF` ignores extension refs, so deriving it would mislabel extensions
/// that are still in use.
/// Async because it shells out to `flatpak list` more than once.
#[tauri::command]
pub async fn scan_flatpak_unused() -> Result<FlatpakReport, String> {
    try_blocking(|| {
        if !flatpak_available() {
            return Err("flatpak is not installed on this system".to_string());
        }

        Ok(scan_unused())
    })
    .await
}

/// Removes exactly the snap revisions the user reviewed and confirmed.
///
/// Nothing here is trusted downstream: the helper re-runs `snap list --all` and refuses the
/// whole request unless every revision is currently disabled. This command's own check is
/// the cheaper first line — an empty selection is an explicit refusal, never a silent
/// success.
/// Async because the helper call waits for the polkit dialog and then for snapd.
#[tauri::command]
pub async fn remove_snap_revisions(selectors: Vec<String>) -> Result<String, String> {
    if selectors.is_empty() {
        return Err("no revisions were selected".to_string());
    }

    try_blocking(move || {
        helper::remove_snap_revisions_via_helper(helper::installed_path(), selectors)
    })
    .await
}

/// Cleans unused runtimes from the **user** Flatpak installation.
///
/// No polkit prompt and no helper: `~/.local/share/flatpak` belongs to the user, and asking
/// for root to delete one's own files would be theatre.
/// Async because `flatpak uninstall --unused` deletes real files and takes as long as it takes.
#[tauri::command]
pub async fn clean_flatpak_user() -> Result<String, String> {
    try_blocking(|| {
        if !flatpak_available() {
            return Err("flatpak is not installed on this system".to_string());
        }

        uninstall_unused_user()
            .map(|_| "Unused runtimes were removed from your user installation".to_string())
    })
    .await
}

/// Cleans unused runtimes from the **system** Flatpak installation.
///
/// Goes through the helper and raises a polkit prompt: `/var/lib/flatpak` is root-owned.
/// Async because the helper call waits for the polkit dialog and then for flatpak.
#[tauri::command]
pub async fn clean_flatpak_system() -> Result<String, String> {
    try_blocking(|| {
        if !flatpak_available() {
            return Err("flatpak is not installed on this system".to_string());
        }

        helper::clean_system_flatpak_via_helper(helper::installed_path())
    })
    .await
}

/// Lists the old versions and downloads Homebrew no longer needs. Removes nothing.
#[tauri::command]
pub async fn scan_brew_cleanup() -> Result<CleanupPreview, String> {
    try_blocking(|| homebrew()?.preview_cleanup()).await
}

/// Runs Homebrew's own cleanup. `shown` is the list the user confirmed: brew is asked again
/// first, and nothing is removed if the answer now holds something that was not in it.
#[tauri::command]
pub async fn clean_brew(shown: CleanupPreview) -> Result<CleanupReport, String> {
    try_blocking(move || homebrew()?.clean(&shown)).await
}
