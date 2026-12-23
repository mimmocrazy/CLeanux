//! Phase 37 — telling "Docker is not installed" apart from "installed, just not running".
//!
//! `socket_missing_availability` is the pure decision behind that distinction: given
//! `docker.service`'s `LoadState` (or the absence of an answer, when `systemctl` could not be
//! asked), it decides which of the two the tab shows. The live read that produces the
//! `LoadState` in the first place (`docker_service_load_state`, an unprivileged `systemctl
//! show`) is exercised by hand in `tests/phase-37/manual-smoke-test.md`, not here.

use super::*;

#[test]
fn a_not_found_unit_is_genuinely_not_installed() {
    let (availability, message) = socket_missing_availability(Some("not-found".to_string()));
    assert_eq!(availability, Availability::NotInstalled);
    assert_eq!(message, "No Docker socket on this machine.");
}

#[test]
fn an_unreadable_load_state_falls_back_to_not_installed() {
    // No systemd on this machine, or the read failed for any reason — the pre-Phase-37 answer,
    // rather than guessing a unit exists that nobody could confirm.
    let (availability, _message) = socket_missing_availability(None);
    assert_eq!(availability, Availability::NotInstalled);
}

#[test]
fn a_loaded_unit_is_installed_but_not_running() {
    // This is the developer's own machine when the bug was reported: `docker.service` loaded,
    // `inactive (dead)`. `LoadState` alone already answers "installed" — the exact
    // `ActiveState` does not change which message this function picks.
    for state in ["loaded", "masked", "bad-setting", "error"] {
        let (availability, message) = socket_missing_availability(Some(state.to_string()));
        assert_eq!(
            availability,
            Availability::NotRunning,
            "LoadState={state:?} must read as installed"
        );
        assert_eq!(
            message,
            "Docker is installed but its daemon is not running."
        );
    }
}
