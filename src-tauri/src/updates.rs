//! The commands the UI calls to see and apply updates across apt, snap and flatpak.
//!
//! Three package managers, three privilege levels, and the scan needs none of them:
//! `apt list --upgradable`, `apt-get -s`, `apt-cache policy`, `snap refresh --list` and
//! `flatpak remote-ls --updates` all answer an ordinary user. So the tab shows the whole
//! picture without ever raising a prompt, and a prompt appears only when something is
//! actually installed.
//!
//! # The simulation is the preview
//!
//! [`preview_upgrade`] returns apt's own `-s` output, parsed. It is not a guess assembled
//! from the upgradable list: it is what apt says it would do, which is the only preview worth
//! confirming. The helper then runs the same simulation again for itself before executing —
//! it does not take this one on trust, and neither should the reader.

use cleanux_updates::{
    apt_available, dnf_available, flatpak_available, pacman_available, scan as scan_all,
    simulate_all, simulate_selected, snap_available, update_user_flatpak, Simulation, UpdateReport,
};

use crate::blocking::{blocking_or, try_blocking};
use crate::helper;

/// Where the helper is installed by the .deb package.
const HELPER_PATH: &str = "/usr/libexec/cleanux/cleanux-helper";

/// Whether any of the three package managers is present.
///
/// Each `*_available()` probe touches the filesystem (`which`-style lookups), so this is
/// offloaded like every other command here rather than treated as free.
#[tauri::command]
pub async fn updates_available() -> bool {
    blocking_or(false, || {
        apt_available()
            || snap_available()
            || flatpak_available()
            || dnf_available()
            || pacman_available()
    })
    .await
}

/// Everything the Updates tab shows, gathered in one call. Unprivileged throughout.
///
/// A package manager that is absent or that fails is not allowed to take the other two down
/// with it: each part degrades to an empty list, and the `*_available` flags say which is
/// which, so "no snap updates" and "no snapd on this machine" never look the same.
#[tauri::command]
pub async fn scan_updates() -> Result<UpdateReport, String> {
    try_blocking(|| {
        if !(apt_available()
            || snap_available()
            || flatpak_available()
            || dnf_available()
            || pacman_available())
        {
            return Err("no supported package manager was found on this machine".to_string());
        }

        Ok(scan_all())
    })
    .await
}

/// What apt says it would do, for the confirmation dialog.
///
/// `names` empty means "everything apt is willing to upgrade". A selection is simulated with
/// the same `--only-upgrade` form the helper will use, which is what makes the dependency it
/// pulls in visible *before* the prompt rather than after the fact.
#[tauri::command]
pub async fn preview_upgrade(names: Vec<String>) -> Result<Simulation, String> {
    try_blocking(move || {
        if names.is_empty() {
            simulate_all()
        } else {
            simulate_selected(&names)
        }
    })
    .await
}

/// Refreshes apt's package index. Downloads lists; installs nothing.
#[tauri::command]
pub async fn refresh_apt_index() -> Result<String, String> {
    try_blocking(|| helper::refresh_apt_index_via_helper(HELPER_PATH)).await
}

/// Upgrades every package apt is willing to move.
///
/// Phased updates are not forced: apt itself defers them, and this path does not argue with
/// that. Selecting one individually does install it, and the UI says so at that moment.
#[tauri::command]
pub async fn upgrade_apt_all() -> Result<String, String> {
    try_blocking(|| helper::upgrade_packages_via_helper(HELPER_PATH, None)).await
}

/// Upgrades only the named packages.
#[tauri::command]
pub async fn upgrade_apt_selected(names: Vec<String>) -> Result<String, String> {
    try_blocking(move || {
        if names.is_empty() {
            return Err("no packages were selected".to_string());
        }

        helper::upgrade_packages_via_helper(HELPER_PATH, Some(names))
    })
    .await
}

/// Refreshes the named snaps, through the helper.
#[tauri::command]
pub async fn refresh_snaps(names: Vec<String>) -> Result<String, String> {
    try_blocking(move || {
        if names.is_empty() {
            return Err("no snaps were selected".to_string());
        }

        helper::refresh_snaps_via_helper(HELPER_PATH, names)
    })
    .await
}

/// Updates the user's own Flatpak installation. No authentication, and the UI says so.
#[tauri::command]
pub async fn update_flatpak_user() -> Result<String, String> {
    try_blocking(update_user_flatpak).await
}

/// Updates the system Flatpak installation, through the helper.
#[tauri::command]
pub async fn update_flatpak_system() -> Result<String, String> {
    try_blocking(|| helper::update_system_flatpak_via_helper(HELPER_PATH)).await
}

/// Refreshes dnf's repository metadata (`dnf makecache`). Downloads metadata; installs nothing.
#[tauri::command]
pub async fn refresh_dnf_index() -> Result<String, String> {
    try_blocking(|| helper::refresh_dnf_index_via_helper(HELPER_PATH)).await
}

/// Upgrades every package dnf is willing to move.
#[tauri::command]
pub async fn upgrade_dnf_all() -> Result<String, String> {
    try_blocking(|| helper::upgrade_dnf_all_via_helper(HELPER_PATH)).await
}

/// Upgrades only the named dnf packages.
#[tauri::command]
pub async fn upgrade_dnf_selected(names: Vec<String>) -> Result<String, String> {
    try_blocking(move || {
        if names.is_empty() {
            return Err("no packages were selected".to_string());
        }

        helper::upgrade_dnf_selected_via_helper(HELPER_PATH, names)
    })
    .await
}

/// Refreshes pacman's repository databases (`pacman -Sy`). Downloads metadata; installs
/// nothing on its own — the UI carries the partial-upgrade warning, the helper does not
/// chain an upgrade automatically.
#[tauri::command]
pub async fn refresh_pacman_index() -> Result<String, String> {
    try_blocking(|| helper::refresh_pacman_index_via_helper(HELPER_PATH)).await
}

/// Upgrades every package pacman is willing to move (`pacman -Su`).
///
/// No selective-upgrade command exists: upgrading a subset of packages against a
/// freshly-synced database is pacman's own documented "partial upgrade" hazard, so this
/// project offers only the all-or-nothing form. See
/// `helper::upgrade_pacman_all_via_helper`'s doc comment for the full reasoning.
#[tauri::command]
pub async fn upgrade_pacman_all() -> Result<String, String> {
    try_blocking(|| helper::upgrade_pacman_all_via_helper(HELPER_PATH)).await
}
