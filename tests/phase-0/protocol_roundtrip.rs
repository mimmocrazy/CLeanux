//! Phase 0 — unit tests for the contract between the app and the privileged helper.
//!
//! They check the protocol survives a serialisation round trip and that hostile input is
//! refused. No filesystem, network or system access.

use cleanux_protocol::{
    parse_request, Action, ActionResult, Request, Response, MAX_ECHO_LEN, MAX_REQUEST_BYTES,
    PROTOCOL_VERSION,
};

#[test]
fn request_survives_serialisation_round_trip() {
    let original = Request::new(Action::Ping {
        echo: "hello".to_string(),
    });

    let json = serde_json::to_string(&original).expect("serialisation failed");
    let restored: Request = serde_json::from_str(&json).expect("deserialisation failed");

    assert_eq!(original, restored);
}

#[test]
fn response_survives_serialisation_round_trip() {
    let original = Response::Ok {
        result: ActionResult::Pong {
            echo: "hello".to_string(),
        },
    };

    let json = serde_json::to_string(&original).expect("serialisation failed");
    let restored: Response = serde_json::from_str(&json).expect("deserialisation failed");

    assert_eq!(original, restored);
}

#[test]
fn the_wire_format_is_what_we_expect() {
    // The helper and the app are separate processes that may be updated at different
    // times, so pin the concrete shape of the JSON, not just the round trip.
    let json = serde_json::to_value(Request::new(Action::Ping {
        echo: "hello".to_string(),
    }))
    .unwrap();

    assert_eq!(json["protocol_version"], PROTOCOL_VERSION);
    assert_eq!(json["action"], "ping");
    assert_eq!(json["echo"], "hello");
}

#[test]
fn unknown_action_is_rejected() {
    // The heart of the security model: an action absent from the enum does not exist.
    let outcome = parse_request(r#"{"protocol_version":2,"action":"run_shell","cmd":"rm -rf /"}"#);

    assert!(
        outcome.is_err(),
        "an action outside the whitelist was accepted"
    );
}

#[test]
fn malformed_json_is_rejected() {
    assert!(parse_request("{not json at all").is_err());
    assert!(parse_request("").is_err());
    assert!(parse_request("null").is_err());
    assert!(parse_request("[]").is_err());
}

#[test]
fn mismatched_protocol_version_is_rejected() {
    // Stops an updated app from talking to a stale helper and misreading its fields.
    let outcome = parse_request(r#"{"protocol_version":999,"action":"ping","echo":"hello"}"#);

    let message = outcome.expect_err("a wrong protocol version was accepted");
    assert!(message.contains("version"), "unclear message: {message}");
}

#[test]
fn oversized_request_is_rejected() {
    // The helper runs as root: without a bound a caller could exhaust its memory.
    let huge = "x".repeat(MAX_REQUEST_BYTES + 1);

    let outcome = parse_request(&huge);

    assert!(outcome.is_err(), "an oversized request was accepted");
}

#[test]
fn overlong_ping_payload_is_rejected() {
    let too_long = Action::Ping {
        echo: "x".repeat(MAX_ECHO_LEN + 1),
    };

    assert!(too_long.validate().is_err());
}

#[test]
fn ping_payload_exactly_at_the_limit_is_accepted() {
    // Confirms the boundary sits exactly where we claim: no off-by-one.
    let at_limit = Action::Ping {
        echo: "x".repeat(MAX_ECHO_LEN),
    };

    assert!(at_limit.validate().is_ok());
}

#[test]
fn ping_payload_with_a_null_byte_is_rejected() {
    let hostile = Action::Ping {
        echo: "hello\0hidden".to_string(),
    };

    assert!(hostile.validate().is_err());
}

#[test]
fn every_response_carries_its_own_exit_code() {
    assert_eq!(
        Response::Ok {
            result: ActionResult::Pong {
                echo: String::new()
            }
        }
        .exit_code(),
        cleanux_protocol::EXIT_OK
    );
    assert_eq!(
        Response::Failed {
            reason: String::new()
        }
        .exit_code(),
        cleanux_protocol::EXIT_FAILED
    );
    assert_eq!(
        Response::Rejected {
            reason: String::new()
        }
        .exit_code(),
        cleanux_protocol::EXIT_REJECTED
    );
}
