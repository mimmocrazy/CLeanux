//! Exposes distro detection to the frontend.
//!
//! One command, called once at startup — [`cleanux_distro::detect`] caches its own result in
//! a `OnceLock`, so nothing here needs to. The frontend uses the answer for coarse IA
//! decisions only (which manager-specific UI mounts, and the Cleaner → Configs tab's
//! "coming soon" gating on Fedora/Arch/openSUSE) — never as the sole gate on whether a
//! privileged action is offered, which stays [`packages::ManagerAvailability`]'s job.

use cleanux_distro::Distro;

use crate::blocking::blocking_or;

/// Detects which distro family this machine belongs to.
///
/// Async because reading `/etc/os-release` is blocking I/O, even though it happens at most
/// once per process thanks to `cleanux_distro::detect`'s own caching.
#[tauri::command]
pub async fn detect_distro() -> Distro {
    blocking_or(Distro::Unknown(String::new()), cleanux_distro::detect).await
}
