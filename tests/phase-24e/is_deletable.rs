//! Phase 24E — which container states a bare `docker rm` would actually succeed on.
//!
//! Pure logic, no daemon needed: `ContainerState::is_deletable` is the gate that decides
//! whether `ContainerRow`'s new Delete button is enabled, and this is the guard against it
//! silently drifting from what the Docker API itself would accept.

use cleanux_docker::ContainerState;

#[test]
fn created_exited_and_dead_are_deletable() {
    assert!(ContainerState::Created.is_deletable());
    assert!(ContainerState::Exited.is_deletable());
    assert!(ContainerState::Dead.is_deletable());
}

#[test]
fn running_restarting_and_paused_are_not() {
    // All three are still "running" for removal purposes — a paused container is frozen, not
    // stopped, and a bare `docker rm` refuses every one of these with a 409.
    assert!(!ContainerState::Running.is_deletable());
    assert!(!ContainerState::Restarting.is_deletable());
    assert!(!ContainerState::Paused.is_deletable());
}

#[test]
fn removing_is_not_deletable_either() {
    // Already mid-removal; offering the button again would race the daemon's own request.
    assert!(!ContainerState::Removing.is_deletable());
}

#[test]
fn an_unrecognised_state_is_conservatively_refused() {
    // This build cannot reason about a state it has never heard of. Refusing is the honest
    // answer, not a guess in either direction.
    assert!(!ContainerState::Unknown("some-future-state".to_string()).is_deletable());
}
