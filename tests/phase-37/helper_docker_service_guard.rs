//! Phase 37 — the pure functions behind starting and stopping `docker.service`.
//!
//! Same shape as `tests/phase-5/helper_unit_guard.rs`: these are private to the helper binary,
//! reached through an `#[path]` module in `main.rs`, and none of them runs `systemctl` — the
//! state they reason about arrives as a fixture built in the test itself. The one thing this
//! action does that actually touches the system — `read_unit_properties`, then `systemctl
//! start`/`stop` — is exercised by hand in `tests/phase-37/manual-smoke-test.md`, the same way
//! Phase 5 left `a_valid_ordinary_unit_gets_past_validation_and_is_decided_by_systemd` to the
//! `CLEANUX_LIVE_SYSTEMD=1` opt-in rather than the default suite.

use std::collections::BTreeMap;

use super::{docker_not_installed_refusal, docker_service_note, DOCKER_SERVICE_UNIT};

fn properties(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|(key, value)| (key.to_string(), value.to_string()))
        .collect()
}

#[test]
fn the_hardcoded_unit_name_is_the_real_docker_service() {
    // Not much of a test, but it is the one thing every other test in this file assumes —
    // if it ever drifted, every message below would be talking about the wrong unit.
    assert_eq!(DOCKER_SERVICE_UNIT, "docker.service");
}

#[test]
fn a_not_found_load_state_is_refused_as_not_installed() {
    let props = properties(&[("LoadState", "not-found")]);
    let reason = docker_not_installed_refusal(&props).expect("must be refused");
    assert!(reason.contains("does not appear to be installed"));
    assert!(reason.contains(DOCKER_SERVICE_UNIT));
}

#[test]
fn a_loaded_unit_is_not_refused_whatever_its_active_state() {
    // "loaded" + "inactive (dead)" is exactly the developer's own machine when this bug was
    // reported — installed, just not running right now. It must sail past this guard so the
    // helper goes on to actually start it.
    for active_state in ["active", "inactive", "activating", "failed"] {
        let props = properties(&[("LoadState", "loaded"), ("ActiveState", active_state)]);
        assert!(
            docker_not_installed_refusal(&props).is_none(),
            "ActiveState={active_state:?} must not be treated as not-installed"
        );
    }
}

#[test]
fn a_missing_load_state_property_is_not_refused() {
    // `properties.get("LoadState")` failing is not the same claim as systemd answering
    // "not-found" — an empty map must not be silently read as "not installed".
    assert!(docker_not_installed_refusal(&properties(&[])).is_none());
}

#[test]
fn starting_never_carries_a_note() {
    // There is nothing to warn about when the unit is coming up — the note exists only to
    // explain a stop that might not stick.
    let props = properties(&[("TriggeredBy", "docker.socket")]);
    assert_eq!(docker_service_note(true, &props), None);
}

#[test]
fn stopping_with_no_triggering_socket_carries_no_note() {
    let props = properties(&[]);
    assert_eq!(docker_service_note(false, &props), None);
}

#[test]
fn stopping_a_socket_activated_unit_explains_it_may_come_back() {
    let props = properties(&[("TriggeredBy", "docker.socket")]);
    let note = docker_service_note(false, &props).expect("a note is always given here");
    assert!(note.contains("docker.socket"));
    assert!(note.contains("may start it again"));
}
