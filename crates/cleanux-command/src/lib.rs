//! Starts the system's own programs from an app that may be running from an `AppImage`.
//!
//! `AppRun` points `LD_LIBRARY_PATH`, `PATH`, `PYTHONHOME` and others into the bundle, for the app
//! itself. A program of the system that inherits them loads the bundle's older libraries and may
//! not start at all: on Fedora 45 neither `flatpak` nor `rpm-ostree` did, because `libcurl` there
//! needs a newer `libssh` than the bundled one.
//!
//! Every program CLeanux runs as the user is therefore started with [`system_command`], and
//! `tests/phase-76/system_command.rs` fails if one is not. The privileged helper does not use this
//! crate: `pkexec` already gives it an environment of its own.

use std::ffi::{OsStr, OsString};
use std::process::Command;

/// A command for `program` that sees the environment as it was outside the bundle. Outside an
/// `AppImage` it is the same as [`Command::new`].
#[must_use]
pub fn system_command(program: impl AsRef<OsStr>) -> Command {
    let mut command = Command::new(program);
    if let Some(bundle) = std::env::var_os("APPDIR") {
        for (name, value) in outside_bundle(std::env::vars_os(), &bundle) {
            match value {
                Some(value) => command.env(name, value),
                None => command.env_remove(name),
            };
        }
    }
    command
}

/// The variables an `AppImage` sets for itself, as they have to be for a program that is not in
/// it. Entries inside `bundle` go, and a variable left with nothing is removed (`None`).
/// Variables that never name the bundle are not listed.
#[must_use]
pub fn outside_bundle(
    variables: impl IntoIterator<Item = (OsString, OsString)>,
    bundle: &OsStr,
) -> Vec<(OsString, Option<OsString>)> {
    if bundle.is_empty() {
        return Vec::new();
    }
    variables
        .into_iter()
        .filter_map(|(name, value)| {
            let entries: Vec<_> = std::env::split_paths(&value).collect();
            let kept: Vec<_> = entries
                .iter()
                .filter(|entry| !entry.starts_with(bundle) && !entry.as_os_str().is_empty())
                .collect();
            if !entries.iter().any(|entry| entry.starts_with(bundle)) {
                return None;
            }
            let value = std::env::join_paths(&kept).ok().filter(|v| !v.is_empty());
            Some((name, value))
        })
        .collect()
}
