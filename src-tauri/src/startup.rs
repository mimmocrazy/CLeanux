//! The commands the UI calls to see and change what runs at login and at boot.
//!
//! Three mechanisms, three privilege levels, and only one of them needs root:
//!
//! - **XDG autostart** — disabled by writing inside the user's own `~/.config/autostart`.
//! - **systemd user units** — `systemctl --user`, no privilege, no prompt.
//! - **systemd system units** — through [`crate::helper`], which re-derives the unit's state
//!   itself and refuses anything on the protected list.
//!
//! The whole *inventory* is unprivileged, including the boot timings: `systemctl` and
//! `systemd-analyze` both answer an ordinary user. So the tab can show everything without
//! ever raising a prompt, and a prompt appears only when a system unit is actually changed.

use cleanux_startup::{
    current_desktop, scan_autostart, scan_units, set_autostart_hidden, set_user_unit_enabled,
    split_result, systemd_available, AutostartEntry, Scope, StartupReport,
};
use std::sync::Arc;

use tauri::State;

use crate::blocking::{blocking_or, try_blocking};
use crate::helper;
use crate::processes::ProcessState;

/// Where the helper is installed by the .deb package.
const HELPER_PATH: &str = "/usr/libexec/cleanux/cleanux-helper";

/// Whether this machine runs systemd at all.
///
/// Nothing else in this module works without it, and a machine without systemd should see a
/// "not available" card rather than three failed scans.
///
/// Async because it looks for systemd on disk, and because it is the gate the whole tab waits on.
#[tauri::command]
pub async fn startup_available() -> bool {
    // "No systemd" is the honest fallback: it shows the "not available" card rather than three
    // scans that would each fail on their own.
    blocking_or(false, systemd_available).await
}

/// Everything the Startup tab shows, gathered in one call.
///
/// A failure in one of the three categories is not allowed to take the other two down with
/// it, and it is not allowed to look like "this machine has nothing here" either: a machine
/// may have no `~/.config/autostart`, or a user manager that is not running, or a system
/// `systemctl` that failed for some other reason — each of those is a genuine error, and
/// `StartupReport::autostart_error`/`user_units_error`/`system_units_error` is where it is
/// reported, distinguishable from a source that scanned cleanly and simply found nothing. The
/// three sources are read independently precisely so that one failing never prevents the
/// other two — which did succeed on this same call — from reaching the UI with fresh data.
///
/// The [`ProcessState`] argument is here only for its icon cache. `cleanux-startup` reads
/// `.desktop` files and deliberately stops there; turning `Icon=gnome-shell` into pixels means
/// walking the session's icon theme, which the Applications tab already does — so the two
/// share one lookup table rather than each keeping their own.
/// Async because it runs `systemctl` twice and parses every `.desktop` file in three
/// directories. The state is cloned out of the borrow before the work starts, because the
/// closure that does it outlives this call.
#[tauri::command]
pub async fn scan_startup(state: State<'_, Arc<ProcessState>>) -> Result<StartupReport, String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        if !systemd_available() {
            return Err("systemd is not installed on this machine".to_string());
        }

        let (mut autostart, autostart_error) = split_result(scan_autostart());
        attach_icons(&state, &mut autostart);

        let (user_units, user_units_error) = split_result(scan_units(Scope::User));
        let (system_units, system_units_error) = split_result(scan_units(Scope::System));

        Ok(StartupReport {
            autostart,
            autostart_error,
            user_units,
            user_units_error,
            system_units,
            system_units_error,
            desktop: current_desktop(),
        })
    })
    .await
}

/// Fills in `icon_data_uri` for every entry whose `.desktop` file named an icon.
///
/// An unresolvable name stays `None` rather than falling back to a generic application glyph:
/// the UI draws the entry's initial instead, which says "this is Nextcloud and we have no
/// picture of it" rather than "this is some application", and only one of those is true.
///
/// systemd units get no icon at all. A unit is not an application — `cups.service` has no
/// `.desktop` file and no icon name — and inventing a gear for each one would decorate the
/// list rather than inform it.
fn attach_icons(state: &ProcessState, entries: &mut [AutostartEntry]) {
    for entry in entries.iter_mut() {
        let Some(name) = entry.icon.clone() else {
            continue;
        };

        entry.icon_data_uri = state.icon_data_uri(&name);
    }
}

/// Hides or un-hides one autostart entry. Unprivileged: it writes in the user's own config.
///
/// Async because it writes a `.desktop` file.
#[tauri::command]
pub async fn set_autostart_enabled(id: String, enabled: bool) -> Result<String, String> {
    try_blocking(move || {
        let path = set_autostart_hidden(&id, !enabled)?;

        Ok(if enabled {
            format!(
                "{id} will run at the next login again ({}). Nothing was started now.",
                path.display()
            )
        } else {
            format!(
                "{id} will not run at the next login ({}). It was not stopped, so it keeps \
             running until you log out.",
                path.display()
            )
        })
    })
    .await
}

/// Enables or disables a systemd **user** unit. No authentication, and the UI says so.
///
/// Async because it runs `systemctl --user`.
#[tauri::command]
pub async fn set_user_unit(id: String, enabled: bool) -> Result<String, String> {
    try_blocking(move || {
        set_user_unit_enabled(&id, enabled)?;

        Ok(if enabled {
            format!(
                "{id} is enabled and will start with your next session. Nothing was started now."
            )
        } else {
            format!(
                "{id} will not start with your next session. It was not stopped, so it keeps \
                 running until you log out."
            )
        })
    })
    .await
}

/// Enables or disables a systemd **system** unit, through the privileged helper.
///
/// The helper's own sentence is returned unchanged: it is the one that knows whether a
/// socket still activates the unit on demand, which is the part a user is most likely to get
/// wrong about what just happened.
/// Async because the helper call waits for the polkit dialog and then for systemd.
#[tauri::command]
pub async fn set_system_unit(id: String, enabled: bool) -> Result<String, String> {
    try_blocking(move || helper::set_system_unit_enabled_via_helper(HELPER_PATH, &id, enabled))
        .await
}
