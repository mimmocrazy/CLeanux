//! Phase 37 — `Action::SetDockerServiceActive`: the protocol side.
//!
//! Unlike `Action::SetSystemUnitEnabled`, this action carries no unit name — `"docker.service"`
//! is a literal inside the helper — so there is nothing for `validate()` to check beyond the
//! shape of the JSON itself, which `parse_request`/serde already guarantee. These tests exist
//! so that guarantee is pinned down rather than assumed.

use cleanux_protocol::{Action, ActionResult, Request, Response};

#[test]
fn validate_accepts_both_directions() {
    assert!(Action::SetDockerServiceActive { active: true }
        .validate()
        .is_ok());
    assert!(Action::SetDockerServiceActive { active: false }
        .validate()
        .is_ok());
}

#[test]
fn the_action_has_its_own_stable_name() {
    assert_eq!(
        Action::SetDockerServiceActive { active: true }.name(),
        "set_docker_service_active"
    );
    // The name identifies the action, not the direction — the helper's audit trail tells
    // start from stop by what it logs, not by which name reached it.
    assert_eq!(
        Action::SetDockerServiceActive { active: false }.name(),
        "set_docker_service_active"
    );
}

#[test]
fn request_survives_serialisation_round_trip() {
    for active in [true, false] {
        let original = Request::new(Action::SetDockerServiceActive { active });

        let json = serde_json::to_string(&original).expect("serialisation failed");
        let restored: Request = serde_json::from_str(&json).expect("deserialisation failed");

        assert_eq!(original, restored);
    }
}

#[test]
fn response_survives_serialisation_round_trip_with_and_without_a_note() {
    for note in [
        None,
        Some("docker.socket still activates it on demand".to_string()),
    ] {
        let original = Response::Ok {
            result: ActionResult::DockerServiceActiveChanged {
                active: false,
                note: note.clone(),
            },
        };

        let json = serde_json::to_string(&original).expect("serialisation failed");
        let restored: Response = serde_json::from_str(&json).expect("deserialisation failed");

        assert_eq!(original, restored);
    }
}
