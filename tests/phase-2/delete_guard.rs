//! Phase 2 — the guards around deleting apt's cached archives.
//!
//! Deletion is the destructive thing this phase adds, and the helper does it as root
//! against a root-owned directory. These tests exercise the refusals: the helper is
//! launched directly, unprivileged, so nothing here can delete anything for real.
//!
//! Deliberately absent: a test that actually deletes a file from the real
//! `/var/cache/apt/archives`. That needs root and a real system directory, neither of which
//! a test suite should touch — the successful path is covered by the manual smoke test
//! instead, same as Phase 1's terminate guard leaves the successful kill manual.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use cleanux_protocol::{Action, Request, Response, EXIT_REJECTED};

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
fn refuses_an_empty_path_list() {
    // Nothing to delete is not the same as "delete everything" — it must be an explicit
    // refusal, not a silent no-op success.
    let output = run_helper(&request(Action::DeleteAptArchives { paths: vec![] }));

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));

    match response_from(&output) {
        Response::Rejected { reason } => {
            assert!(reason.contains("no paths"), "unhelpful refusal: {reason}")
        }
        other => panic!("expected a rejection, got {other:?}"),
    }
}

#[test]
fn refuses_a_path_outside_the_archives_root() {
    // /etc/passwd exists, so canonicalize succeeds, but it is nowhere near the apt
    // archives directory: the confinement check must be what stops this, not existence.
    let output = run_helper(&request(Action::DeleteAptArchives {
        paths: vec!["/etc/passwd".into()],
    }));

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));

    match response_from(&output) {
        Response::Rejected { reason } => assert!(
            reason.contains("not inside"),
            "the refusal does not explain itself: {reason}"
        ),
        other => panic!("expected a rejection, got {other:?}"),
    }
}

#[test]
fn refuses_a_nonexistent_path_under_the_root() {
    // A path that does not exist cannot be canonicalised, so there is nothing real to
    // confine or delete — a typo must not masquerade as a completed cleanup.
    let output = run_helper(&request(Action::DeleteAptArchives {
        paths: vec!["/var/cache/apt/archives/does-not-exist.deb".into()],
    }));

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
    assert!(matches!(response_from(&output), Response::Rejected { .. }));
}

#[test]
fn refuses_a_traversal_attempt() {
    // A `..` component resolving back out of the archives root, e.g. straight to
    // /etc/passwd, must be caught by canonicalising before the containment check.
    let output = run_helper(&request(Action::DeleteAptArchives {
        paths: vec!["/var/cache/apt/archives/../../../etc/passwd".into()],
    }));

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
}

#[test]
fn the_audit_trail_names_the_action() {
    let output = run_helper(&request(Action::DeleteAptArchives {
        paths: vec!["/etc/passwd".into()],
    }));

    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        stderr.contains("delete_apt_archives") || stderr.contains("REJECTED"),
        "the refusal was not recorded: {stderr}"
    );
}
