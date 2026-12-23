//! Phase 0 — integration tests for the full round trip with the privileged helper.
//!
//! These launch the `cleanux-helper` binary **directly, without root and without pkexec**:
//! what we verify here is the protocol, not privilege elevation. That is why they also run
//! in CI.
//!
//! The real pkexec round trip (which needs the .policy file installed and interactive
//! authentication) is covered by the manual smoke test
//! `tests/phase-0/smoke-test-pkexec.sh`.
//!
//! The `Ping` action does not touch the system: no test here writes to the filesystem,
//! dpkg or systemd.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use cleanux_protocol::{Action, ActionResult, Request, Response, EXIT_OK};

/// Runs the helper with `input` on stdin and returns its output.
fn run_helper(input: &str) -> Output {
    let mut process = Command::new(env!("CARGO_BIN_EXE_cleanux-helper"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("could not start the helper");

    process
        .stdin
        .as_mut()
        .expect("stdin unavailable")
        .write_all(input.as_bytes())
        .expect("could not write to stdin");

    process
        .wait_with_output()
        .expect("waiting on helper failed")
}

fn response_from(output: &Output) -> Response {
    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str(stdout.trim())
        .unwrap_or_else(|e| panic!("helper produced an invalid response: {e}\nstdout: {stdout}"))
}

#[test]
fn ping_completes_the_round_trip_and_returns_pong() {
    let request = serde_json::to_string(&Request::new(Action::Ping {
        echo: "cleanux".to_string(),
    }))
    .unwrap();

    let output = run_helper(&request);

    assert_eq!(
        output.status.code(),
        Some(EXIT_OK),
        "unexpected exit code; stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(
        response_from(&output),
        Response::Ok {
            result: ActionResult::Pong {
                echo: "cleanux".to_string()
            }
        }
    );
}

#[test]
fn the_payload_comes_back_intact() {
    // Non-ASCII characters: proves the round trip is UTF-8 clean end to end.
    let payload = "àèìòù — 日本語 — \"quotes\" and \\backslash";
    let request = serde_json::to_string(&Request::new(Action::Ping {
        echo: payload.to_string(),
    }))
    .unwrap();

    let output = run_helper(&request);

    match response_from(&output) {
        Response::Ok {
            result: ActionResult::Pong { echo },
        } => assert_eq!(echo, payload),
        other => panic!("unexpected response: {other:?}"),
    }
}

#[test]
fn every_invocation_leaves_an_audit_trail() {
    // The helper runs as root: without a trail we would never know what it did, or for whom.
    let request = serde_json::to_string(&Request::new(Action::Ping {
        echo: "audit-check".to_string(),
    }))
    .unwrap();

    let output = run_helper(&request);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert!(
        stderr.contains("RUNNING action 'ping'"),
        "the executed action was not recorded; stderr: {stderr}"
    );
    assert!(
        stderr.contains("caller_uid="),
        "the trail does not record the caller; stderr: {stderr}"
    );
}

#[test]
fn the_helper_writes_nothing_extraneous_to_stdout() {
    // stdout is the protocol channel: any extra line would break parsing on the app side.
    let request = serde_json::to_string(&Request::new(Action::Ping {
        echo: "clean".to_string(),
    }))
    .unwrap();

    let output = run_helper(&request);
    let stdout = String::from_utf8_lossy(&output.stdout);

    assert_eq!(
        stdout.trim().lines().count(),
        1,
        "stdout must hold exactly one JSON line; stdout: {stdout}"
    );
}
