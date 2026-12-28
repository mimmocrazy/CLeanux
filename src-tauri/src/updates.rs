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

use cleanux_brew::{Brew, PackageKind, UpgradePlan};
use cleanux_updates::system_image::{download_system_image, system_image_available};
use cleanux_updates::{
    apt_available, dnf_available, flatpak_available, pacman_available, scan as scan_all,
    simulate_all, simulate_selected, snap_available, update_user_flatpak, Simulation, UpdateReport,
};

use crate::blocking::{blocking_or, try_blocking};
use crate::helper;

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
            || system_image_available()
            || Brew::find().is_some()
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
            || pacman_available()
            || system_image_available()
            || Brew::find().is_some())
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
    try_blocking(|| helper::refresh_apt_index_via_helper(helper::installed_path())).await
}

/// Upgrades every package apt is willing to move.
///
/// Phased updates are not forced: apt itself defers them, and this path does not argue with
/// that. Selecting one individually does install it, and the UI says so at that moment.
#[tauri::command]
pub async fn upgrade_apt_all() -> Result<String, String> {
    try_blocking(|| helper::upgrade_packages_via_helper(helper::installed_path(), None)).await
}

/// Upgrades only the named packages.
#[tauri::command]
pub async fn upgrade_apt_selected(names: Vec<String>) -> Result<String, String> {
    try_blocking(move || {
        if names.is_empty() {
            return Err("no packages were selected".to_string());
        }

        helper::upgrade_packages_via_helper(helper::installed_path(), Some(names))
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

        helper::refresh_snaps_via_helper(helper::installed_path(), names)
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
    try_blocking(|| helper::update_system_flatpak_via_helper(helper::installed_path())).await
}

/// Refreshes dnf's repository metadata (`dnf makecache`). Downloads metadata; installs nothing.
#[tauri::command]
pub async fn refresh_dnf_index() -> Result<String, String> {
    try_blocking(|| helper::refresh_dnf_index_via_helper(helper::installed_path())).await
}

/// Upgrades every package dnf is willing to move.
#[tauri::command]
pub async fn upgrade_dnf_all() -> Result<String, String> {
    try_blocking(|| helper::upgrade_dnf_all_via_helper(helper::installed_path())).await
}

/// Upgrades only the named dnf packages.
#[tauri::command]
pub async fn upgrade_dnf_selected(names: Vec<String>) -> Result<String, String> {
    try_blocking(move || {
        if names.is_empty() {
            return Err("no packages were selected".to_string());
        }

        helper::upgrade_dnf_selected_via_helper(helper::installed_path(), names)
    })
    .await
}

/// Refreshes pacman's repository databases (`pacman -Sy`). Downloads metadata; installs
/// nothing on its own — the UI carries the partial-upgrade warning, the helper does not
/// chain an upgrade automatically.
#[tauri::command]
pub async fn refresh_pacman_index() -> Result<String, String> {
    try_blocking(|| helper::refresh_pacman_index_via_helper(helper::installed_path())).await
}

/// Upgrades every package pacman is willing to move (`pacman -Su`).
///
/// No selective-upgrade command exists: upgrading a subset of packages against a
/// freshly-synced database is pacman's own documented "partial upgrade" hazard, so this
/// project offers only the all-or-nothing form. See
/// `helper::upgrade_pacman_all_via_helper`'s doc comment for the full reasoning.
#[tauri::command]
pub async fn upgrade_pacman_all() -> Result<String, String> {
    try_blocking(|| helper::upgrade_pacman_all_via_helper(helper::installed_path())).await
}

/// Downloads the newest system image on Silverblue and Bluefin (`rpm-ostree upgrade`), ready for
/// the next restart. Run as the user: rpm-ostree asks for a password itself if it wants one.
#[tauri::command]
pub async fn update_system_image() -> Result<String, String> {
    try_blocking(download_system_image).await
}

/// CLeanux as its own Homebrew cask. Its installer needs a password for the helper, and brew can
/// ask for one only in a terminal: from here it would stop half way.
pub(crate) const OWN_CASK: &str = "cleanux";

pub(crate) fn homebrew() -> Result<Brew, String> {
    Brew::find().ok_or_else(|| "Homebrew is not installed on this system".to_string())
}

/// Whether `name`, with or without its tap, is CLeanux itself.
pub(crate) fn is_own_cask(kind: PackageKind, name: &str) -> bool {
    kind == PackageKind::Cask && name.rsplit('/').next() == Some(OWN_CASK)
}

fn refuse_own_cask(kind: PackageKind, names: &[String]) -> Result<(), String> {
    if names.iter().any(|name| is_own_cask(kind, name)) {
        return Err(
            "CLeanux cannot update itself through Homebrew. Run brew upgrade in a terminal."
                .to_string(),
        );
    }
    Ok(())
}

/// Fetches Homebrew's index (`brew update`), which also updates Homebrew itself.
#[tauri::command]
pub async fn refresh_brew_index() -> Result<String, String> {
    try_blocking(|| {
        homebrew()?.refresh()?;
        Ok("Homebrew’s index was refreshed.".to_string())
    })
    .await
}

/// What upgrading the named Homebrew packages would change, by brew's own dry run: the packages
/// they need, and the installed ones that need them, move too.
#[tauri::command]
pub async fn preview_brew_upgrade(
    kind: PackageKind,
    names: Vec<String>,
) -> Result<UpgradePlan, String> {
    try_blocking(move || {
        refuse_own_cask(kind, &names)?;
        homebrew()?.preview_upgrade(kind, &names)
    })
    .await
}

/// Runs the plans the user confirmed. Each is worked out again first, and refused if it has grown.
#[tauri::command]
pub async fn upgrade_brew(plans: Vec<UpgradePlan>) -> Result<String, String> {
    try_blocking(move || {
        for plan in &plans {
            refuse_own_cask(plan.kind, &plan.requested)?;
        }
        let homebrew = homebrew()?;
        for plan in &plans {
            homebrew.upgrade(plan)?;
        }
        Ok("Homebrew has finished updating.".to_string())
    })
    .await
}
