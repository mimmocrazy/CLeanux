//! The commands behind the unified application uninstaller: one list spanning apt, snap and
//! Flatpak, and one uninstall action per source.
//!
//! Scanning is entirely unprivileged, exactly like the individual apt/snap/Flatpak audits
//! this module sits beside: `dpkg`/`dpkg-query`/`apt-mark` answer any local user, as does
//! snapd's socket and `flatpak list`. Only three things need root — uninstalling an apt
//! package, removing a snap, and uninstalling from the **system** Flatpak installation — and
//! each goes through [`crate::helper`], which re-derives fresh state itself before acting
//! rather than trusting anything decided here. The Flatpak **user** installation never
//! involves the helper: it is the user's own directory, so uninstalling from it asks for
//! nothing.
//!
//! # Graceful degradation
//!
//! A machine without snap, Flatpak or dpkg simply contributes nothing from that source, the
//! same way [`crate::packages`] already treats a missing package manager as "nothing to
//! scan" rather than an error. Phase 47 gave dnf-sourced rows a real privileged uninstall,
//! going through the helper the same way apt/snap/system-Flatpak do. Phase 49 does the same
//! for pacman-sourced rows, gated on [`cleanux_pacman::pacman_available`] the same way dnf's
//! is gated on `rpm_available`.

use std::path::Path;
use std::sync::Arc;

use cleanux_brew::{Brew, BrewPackage, PackageKind};
use cleanux_concurrency::fan_out;
use cleanux_distro::image_based;
use cleanux_dnf::rpm_available;
use cleanux_dpkg::dpkg_available;
use cleanux_flatpak::{flatpak_available, list_installed_apps, uninstall_app, Installation};
use cleanux_pacman::pacman_available;
use cleanux_protocol::{
    is_dnf_protected, validate_package_selector, validate_rpm_package_selector,
    MAX_CONFIRMED_REMOVALS,
};
use cleanux_snap::{parse_installed_snaps, query_snapd, snap_available, SNAPD_SOCKET_PATH};
use cleanux_updates::removal::{plan_apt_removal, plan_dnf_removal, RemovalPlan};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::blocking::try_blocking;
use crate::helper;
use crate::processes::ProcessState;
use crate::updates::{homebrew, is_own_cask};

/// Which package manager an [`InstalledApp`] came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AppSource {
    Apt,
    Snap,
    Flatpak,
    Dnf,
    Pacman,
    Brew,
}

/// One application the unified uninstaller offers, whatever source it came from.
///
/// A single shape for three different backends, on purpose: the list view sorts, searches
/// and filters one array rather than three, and only the confirmation dialog needs to know
/// enough about a row's source to phrase what removing it actually does.
#[derive(Debug, Clone, Serialize)]
pub struct InstalledApp {
    /// `{source}:{identifier}` (Flatpak: `{source}:{installation}:{identifier}`, since the
    /// same app id can exist in both installations at once) — stable across a re-scan and
    /// safe to use as a list key.
    pub id: String,
    pub name: String,
    pub source: AppSource,
    /// What the underlying tool takes to act on this app: an apt package name, a snap name,
    /// or a Flatpak app id.
    pub identifier: String,
    /// apt and pacman only — dnf's required rpm queryformat has no `%{ARCH}` field.
    pub architecture: Option<String>,
    pub version: Option<String>,
    pub size_bytes: Option<u64>,
    pub icon_data_uri: Option<String>,
    /// Flatpak only.
    pub installation: Option<Installation>,
    /// apt and pacman only — rpm tracks nothing equivalent. Informational, never a filter —
    /// see `cleanux_dpkg::InstalledApp`'s own docs.
    pub manually_installed: Option<bool>,
    /// apt only, when this app's package also backs other `.desktop` entries. Empty
    /// otherwise.
    pub shares_package_with: Vec<String>,
    /// Homebrew only.
    pub brew: Option<BrewDetails>,
}

/// What Homebrew says about one of its packages, beyond what every source has.
#[derive(Debug, Clone, Serialize)]
pub struct BrewDetails {
    pub kind: PackageKind,
    pub description: Option<String>,
    /// Every installed version. Sent back on uninstall, which removes them all.
    pub versions: Vec<String>,
    /// Installed packages that would stop working without this one.
    pub needed_by: Vec<String>,
    pub pinned: bool,
    /// CLeanux itself, whose removal needs a password brew can ask for only in a terminal.
    pub own: bool,
}

/// Scans apt, snap, both Flatpak installations, dnf and pacman, returning one combined list.
///
/// Homebrew is not among them: it can take several seconds to answer the first time, and nobody
/// should wait for it to see the rest. [`scan_brew_apps`] asks it on its own.
///
/// Async because it spawns several subprocesses (`dpkg -S`, `dpkg-query`, `apt-mark`, `flatpak
/// list` twice) and opens snapd's socket, in sequence.
#[tauri::command]
pub async fn scan_installed_apps(
    state: State<'_, Arc<ProcessState>>,
) -> Result<Vec<InstalledApp>, String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        let mut apps = apt_apps(&state);
        apps.extend(snap_apps(&state));

        let flatpak_installations = [Installation::System, Installation::User];
        for installed in fan_out(&flatpak_installations, 2, |installation| {
            flatpak_apps(&state, *installation)
        }) {
            apps.extend(installed);
        }

        apps.extend(dnf_apps(&state));
        apps.extend(pacman_apps(&state));

        apps.sort_by_key(|app| app.name.to_lowercase());
        Ok(apps)
    })
    .await
}

/// What was installed from Homebrew, or why it would not say. A machine without it has none.
#[tauri::command]
pub async fn scan_brew_apps() -> Result<Vec<InstalledApp>, String> {
    try_blocking(|| Brew::find().map_or_else(|| Ok(Vec::new()), |homebrew| brew_apps(&homebrew)))
        .await
}

/// `{source}:{identifier}` id formats, pulled out as pure functions so `tests/phase-34/
/// apps_tests.rs` can assert on them without touching real dpkg/snapd/flatpak.
fn apt_app_id(desktop_id: &str) -> String {
    format!("apt:{desktop_id}")
}

fn snap_app_id(name: &str) -> String {
    format!("snap:{name}")
}

fn flatpak_app_id(installation: Installation, app_id: &str) -> String {
    format!("flatpak:{}:{}", installation.label(), app_id)
}

fn dnf_app_id(desktop_id: &str) -> String {
    format!("dnf:{desktop_id}")
}

fn pacman_app_id(desktop_id: &str) -> String {
    format!("pacman:{desktop_id}")
}

/// Flatpak reports an empty string, never absence, when metadata carries no name — fall back
/// to the app id so the list never shows a blank row.
fn flatpak_display_name(name: String, app_id: &str) -> String {
    if name.is_empty() {
        app_id.to_string()
    } else {
        name
    }
}

/// Same empty-string-means-absent convention as [`flatpak_display_name`], but for the
/// optional version field: `None` rather than a blank string sitting where a version goes.
fn flatpak_display_version(version: String) -> Option<String> {
    if version.is_empty() {
        None
    } else {
        Some(version)
    }
}

fn apt_apps(state: &ProcessState) -> Vec<InstalledApp> {
    if !dpkg_available() {
        return Vec::new();
    }

    cleanux_dpkg::scan_installed_apps()
        .into_iter()
        .map(|app| InstalledApp {
            id: apt_app_id(&app.desktop_id),
            name: app.name,
            source: AppSource::Apt,
            identifier: app.package_name,
            architecture: Some(app.architecture),
            version: Some(app.version),
            size_bytes: Some(app.size_bytes),
            icon_data_uri: app.icon.and_then(|name| state.icon_data_uri(&name)),
            installation: None,
            manually_installed: Some(app.manually_installed),
            shares_package_with: app.shares_package_with,
            brew: None,
        })
        .collect()
}

fn snap_apps(state: &ProcessState) -> Vec<InstalledApp> {
    if !snap_available() {
        return Vec::new();
    }

    let Ok(body) = query_snapd(Path::new(SNAPD_SOCKET_PATH)) else {
        return Vec::new();
    };
    let Ok(installed) = parse_installed_snaps(&body) else {
        return Vec::new();
    };

    installed
        .into_iter()
        .map(|snap| InstalledApp {
            id: snap_app_id(&snap.name),
            icon_data_uri: state.icon_for_snap(&snap.name),
            name: snap.name.clone(),
            source: AppSource::Snap,
            identifier: snap.name,
            architecture: None,
            version: Some(snap.version),
            size_bytes: Some(snap.size_bytes),
            installation: None,
            manually_installed: None,
            shares_package_with: Vec::new(),
            brew: None,
        })
        .collect()
}

fn flatpak_apps(state: &ProcessState, installation: Installation) -> Vec<InstalledApp> {
    if !flatpak_available() {
        return Vec::new();
    }

    let Ok(apps) = list_installed_apps(installation) else {
        return Vec::new();
    };

    apps.into_iter()
        .map(|app| InstalledApp {
            id: flatpak_app_id(installation, &app.app_id),
            name: flatpak_display_name(app.name, &app.app_id),
            source: AppSource::Flatpak,
            icon_data_uri: state.icon_for_desktop_id(&app.app_id),
            identifier: app.app_id,
            architecture: None,
            version: flatpak_display_version(app.version),
            size_bytes: app.size_bytes,
            installation: Some(installation),
            manually_installed: None,
            shares_package_with: Vec::new(),
            brew: None,
        })
        .collect()
}

/// Fedora/rpm-sourced apps, listed the same way apt's are — reusing `cleanux_dpkg::InstalledApp`
/// since `cleanux_dnf::scan_installed_apps` returns exactly that shape (see the crate's own doc
/// comment for why). `architecture` is always `None`: the required rpm queryformat has no
/// `%{ARCH}` field, and reporting `Some("")` would show a misleading blank value instead of
/// omitting it. `manually_installed`/`installation` are apt/Flatpak-only concepts rpm has
/// no equivalent for.
fn dnf_apps(state: &ProcessState) -> Vec<InstalledApp> {
    // The programs inside a system image cannot be removed one by one.
    if !rpm_available() || image_based() {
        return Vec::new();
    }

    cleanux_dnf::scan_installed_apps()
        .into_iter()
        .map(|app| InstalledApp {
            id: dnf_app_id(&app.desktop_id),
            name: app.name,
            source: AppSource::Dnf,
            identifier: app.package_name,
            architecture: None,
            version: Some(app.version),
            size_bytes: Some(app.size_bytes),
            icon_data_uri: app.icon.and_then(|name| state.icon_data_uri(&name)),
            installation: None,
            manually_installed: None,
            shares_package_with: app.shares_package_with,
            brew: None,
        })
        .collect()
}

/// Arch/pacman-sourced apps, listed the same way apt's are — reusing `cleanux_dpkg::InstalledApp`
/// since `cleanux_pacman::scan_installed_apps` returns exactly that shape (see the crate's own
/// doc comment for why). Unlike `dnf_apps`, `architecture` and `manually_installed` are real
/// data here, not `None`: pacman's local database has a genuine `%ARCH%` field and a genuine
/// `%REASON%`-derived install-reason signal that rpm's required queryformat cannot give.
fn pacman_apps(state: &ProcessState) -> Vec<InstalledApp> {
    if !pacman_available() {
        return Vec::new();
    }

    cleanux_pacman::scan_installed_apps()
        .into_iter()
        .map(|app| InstalledApp {
            id: pacman_app_id(&app.desktop_id),
            name: app.name,
            source: AppSource::Pacman,
            identifier: app.package_name,
            architecture: Some(app.architecture),
            version: Some(app.version),
            size_bytes: Some(app.size_bytes),
            icon_data_uri: app.icon.and_then(|name| state.icon_data_uri(&name)),
            installation: None,
            manually_installed: Some(app.manually_installed),
            shares_package_with: app.shares_package_with,
            brew: None,
        })
        .collect()
}

/// What was installed from Homebrew on purpose. The packages that came along with those are left
/// out, as the libraries of every other source are.
fn brew_apps(homebrew: &Brew) -> Result<Vec<InstalledApp>, String> {
    Ok(homebrew
        .installed()?
        .into_iter()
        .filter(|package| package.on_request)
        .map(brew_app)
        .collect())
}

fn brew_app(package: BrewPackage) -> InstalledApp {
    let kind = match package.kind {
        PackageKind::Formula => "formula",
        PackageKind::Cask => "cask",
    };
    InstalledApp {
        id: format!("brew:{kind}:{}", package.name),
        // A package from someone's own tap is named with it: `user/tap/tool`.
        name: package
            .name
            .rsplit('/')
            .next()
            .unwrap_or(&package.name)
            .to_string(),
        source: AppSource::Brew,
        version: package.versions.last().cloned(),
        size_bytes: package.size_bytes,
        architecture: None,
        icon_data_uri: None,
        installation: None,
        manually_installed: Some(true),
        shares_package_with: Vec::new(),
        brew: Some(BrewDetails {
            kind: package.kind,
            description: package.description,
            versions: package.versions,
            needed_by: package.needed_by,
            pinned: package.pinned,
            own: is_own_cask(package.kind, &package.name),
        }),
        identifier: package.name,
    }
}

/// Lists every package that uninstalling `selector` would remove, dependents included.
///
/// Read-only and unprivileged. Only apt and dnf need it: snap and Flatpak remove the one
/// application, and `pacman -R` refuses by itself when something still depends on the package.
/// Async because apt and rpm both load their whole database first.
#[tauri::command]
pub async fn preview_uninstall(source: AppSource, selector: String) -> Result<RemovalPlan, String> {
    try_blocking(move || {
        let mut plan = match source {
            AppSource::Apt => {
                validate_package_selector(&selector)?;
                plan_apt_removal(&selector)
            }
            AppSource::Dnf => {
                validate_rpm_package_selector(&selector)?;
                plan_dnf_removal(&selector, is_dnf_protected)
            }
            AppSource::Snap | AppSource::Flatpak | AppSource::Pacman | AppSource::Brew => {
                Err("this source removes nothing beyond the application itself".to_string())
            }
        }?;
        if plan.blocked.is_none() && plan.packages.len() > MAX_CONFIRMED_REMOVALS {
            plan.blocked = Some(format!(
                "It would remove {} packages, more than CLeanux takes away in one go.",
                plan.packages.len()
            ));
        }
        Ok(plan)
    })
    .await
}

/// Uninstalls one apt package outright, along with exactly the packages in `confirmed_removals`.
///
/// Config files are deliberately left behind: the existing Configs tab (Phase 3) is the tool
/// for that, as a separate, explicit step.
/// Async because the helper call waits for the polkit dialog and then for `apt-get remove`.
#[tauri::command]
pub async fn uninstall_apt_package(
    selector: String,
    confirmed_removals: Vec<String>,
) -> Result<String, String> {
    try_blocking(move || {
        helper::uninstall_apt_package_via_helper(
            helper::installed_path(),
            selector,
            confirmed_removals,
        )
    })
    .await
}

/// Removes one snap outright, along with its data.
///
/// Async because the helper call waits for the polkit dialog and then for `snap remove`.
#[tauri::command]
pub async fn uninstall_snap(name: String) -> Result<String, String> {
    try_blocking(move || helper::remove_snap_via_helper(helper::installed_path(), name)).await
}

/// Uninstalls one application from the **user** Flatpak installation.
///
/// No polkit prompt and no helper: `~/.local/share/flatpak` belongs to the user, and asking
/// for root to remove one's own application would be theatre.
/// Async because `flatpak uninstall` deletes real files and takes as long as it takes.
#[tauri::command]
pub async fn uninstall_flatpak_user(app_id: String) -> Result<String, String> {
    try_blocking(move || {
        if !flatpak_available() {
            return Err("flatpak is not installed on this system".to_string());
        }

        uninstall_app(Installation::User, &app_id).map(|()| format!("Uninstalled {app_id}"))
    })
    .await
}

/// Uninstalls one application from the **system** Flatpak installation.
///
/// Goes through the helper and raises a polkit prompt: `/var/lib/flatpak` is root-owned.
/// Async because the helper call waits for the polkit dialog and then for `flatpak uninstall`.
#[tauri::command]
pub async fn uninstall_flatpak_system(app_id: String) -> Result<String, String> {
    try_blocking(move || {
        helper::uninstall_system_flatpak_via_helper(helper::installed_path(), app_id)
    })
    .await
}

/// Uninstalls one rpm package outright, along with exactly the packages in `confirmed_removals`.
///
/// Config files are out of scope here just as they are for apt: rpm's `.rpmsave`/`.rpmnew`
/// lifecycle is a different event from dpkg's residual-config state and is not handled by
/// this app yet.
/// Async because the helper call waits for the polkit dialog and then for `dnf remove`.
#[tauri::command]
pub async fn uninstall_dnf_package(
    selector: String,
    confirmed_removals: Vec<String>,
) -> Result<String, String> {
    try_blocking(move || {
        helper::uninstall_dnf_package_via_helper(
            helper::installed_path(),
            selector,
            confirmed_removals,
        )
    })
    .await
}

/// Uninstalls one pacman package outright.
///
/// Config files are out of scope here just as they are for apt/dnf: `.pacnew`/`.pacsave`
/// handling is a different lifecycle event from dpkg's residual-config state and is not
/// handled by this app yet. Plain `pacman -R` — dependencies now left unneeded and any
/// configuration files are left in place, the same conservative choice apt/dnf make.
/// Async because the helper call waits for the polkit dialog and then for `pacman -R`.
#[tauri::command]
pub async fn uninstall_pacman_package(selector: String) -> Result<String, String> {
    try_blocking(move || {
        helper::uninstall_pacman_package_via_helper(helper::installed_path(), selector)
    })
    .await
}

/// Uninstalls one Homebrew package, all its versions. No password: Homebrew's folder belongs to
/// the user. `versions` is what was on screen, and brew's list is read again before acting.
#[tauri::command]
pub async fn uninstall_brew_package(
    kind: PackageKind,
    name: String,
    versions: Vec<String>,
) -> Result<String, String> {
    try_blocking(move || {
        if is_own_cask(kind, &name) {
            return Err("CLeanux cannot uninstall itself through Homebrew. Run brew uninstall in a terminal.".to_string());
        }
        homebrew()?.uninstall(kind, &name, &versions)?;
        Ok(format!("Uninstalled {name}"))
    })
    .await
}

#[cfg(test)]
#[path = "../../tests/phase-34/apps_tests.rs"]
mod apps_tests;

#[cfg(test)]
#[path = "../../tests/phase-76/brew_in_app.rs"]
mod brew_in_app;
