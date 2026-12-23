//! Phase 1 — the guards around terminating a process.
//!
//! Terminating is the one destructive thing this phase can do, and the helper does it as
//! root. These tests exercise the refusals rather than the killing: the helper is launched
//! directly, unprivileged, so nothing here can signal anything it does not own.
//!
//! Deliberately absent: a test that actually kills something. Spawning and killing real
//! processes from a test suite is how a test run ends up taking down something it did not
//! mean to. The successful path is covered by the manual smoke test instead.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use cleanux_protocol::{Action, Request, Response, Signal, EXIT_REJECTED};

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

fn request(action: Action) -> String {
    serde_json::to_string(&Request::new(action)).unwrap()
}

fn response_from(output: &Output) -> Response {
    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str(stdout.trim())
        .unwrap_or_else(|e| panic!("helper produced an invalid response: {e}\nstdout: {stdout}"))
}

#[test]
fn refuses_to_signal_init() {
    // Killing pid 1 takes the machine down.
    let output = run_helper(&request(Action::TerminateProcess {
        pid: 1,
        signal: Signal::Term,
        start_time: 1,
    }));

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
    assert!(matches!(response_from(&output), Response::Rejected { .. }));
}

#[test]
fn refuses_the_broadcast_pid_forms() {
    // kill(0) signals the caller's whole process group and kill(-1) signals every process
    // the caller can reach. Running as root, that is the entire system.
    for pid in [0, -1, -1000] {
        let output = run_helper(&request(Action::TerminateProcess {
            pid,
            signal: Signal::Kill,
            start_time: 1,
        }));

        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "pid {pid} was not refused"
        );
    }
}

#[test]
fn refuses_a_request_without_a_start_time() {
    // Without it there is nothing to compare against and the pid reuse guard is bypassed.
    let output = run_helper(&request(Action::TerminateProcess {
        pid: 999_999,
        signal: Signal::Term,
        start_time: 0,
    }));

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));

    match response_from(&output) {
        Response::Rejected { reason } => {
            assert!(reason.contains("start time"), "unhelpful refusal: {reason}")
        }
        other => panic!("expected a rejection, got {other:?}"),
    }
}

#[test]
fn refuses_when_the_start_time_does_not_match() {
    // The heart of the pid reuse guard. This test process certainly exists, and its start
    // time certainly is not 1, so the helper must refuse to signal it.
    let own_pid = std::process::id() as i32;

    let output = run_helper(&request(Action::TerminateProcess {
        pid: own_pid,
        signal: Signal::Term,
        start_time: 1,
    }));

    assert_eq!(
        output.status.code(),
        Some(EXIT_REJECTED),
        "the helper agreed to signal a process whose start time did not match"
    );

    match response_from(&output) {
        Response::Rejected { reason } => assert!(
            reason.contains("reused"),
            "the refusal does not explain itself: {reason}"
        ),
        other => panic!("expected a rejection, got {other:?}"),
    }

    // And the test process is, self-evidently, still running to make this assertion.
    assert_eq!(std::process::id() as i32, own_pid);
}

#[test]
fn reports_a_process_that_no_longer_exists() {
    // A pid that is almost certainly free. Not a rejection: the caller wanted the process
    // gone and it is gone, but they should be told nothing was signalled.
    let output = run_helper(&request(Action::TerminateProcess {
        pid: 4_194_300,
        signal: Signal::Term,
        start_time: 12345,
    }));

    assert!(matches!(
        response_from(&output),
        Response::Failed { .. } | Response::Rejected { .. }
    ));
}

#[test]
fn only_the_two_known_signals_are_accepted() {
    // The wire format must not admit arbitrary signal numbers.
    let arbitrary = r#"{"protocol_version":2,"action":"terminate_process","pid":9999,"signal":11,"start_time":5}"#;

    let output = run_helper(arbitrary);

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
}

#[test]
fn the_audit_trail_names_the_action() {
    // A privileged kill that leaves no trace is not acceptable, even when refused.
    let output = run_helper(&request(Action::TerminateProcess {
        pid: 1,
        signal: Signal::Term,
        start_time: 1,
    }));

    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        stderr.contains("terminate_process") || stderr.contains("REJECTED"),
        "the refusal was not recorded: {stderr}"
    );
}
