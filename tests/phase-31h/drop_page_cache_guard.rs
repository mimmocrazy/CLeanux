//! Phase 31H — the guard around dropping the page cache.
//!
//! [`cleanux_protocol::Action::DropPageCache`] is fieldless, so there is nothing for
//! `validate()` to reject — the whole safety story is that the helper decides what happens
//! and the request cannot change it. What this file actually exercises is the one thing that
//! *is* worth spawning the real binary for: run unprivileged, the helper must fail the way a
//! well-behaved program fails — a structured [`Response::Failed`] naming the path it could not
//! write to — never a panic, never an unhandled `Result`, and never a crash that leaves no JSON
//! on stdout for the caller to parse.
//!
//! Unlike the apt/flatpak/snap actions elsewhere in this suite, this one is safe to actually
//! run in CI: `/proc/sys/vm/drop_caches` write-fails instantly and deterministically as a
//! non-root user, with no lock file, no network reach and no package state to disturb — so this
//! is an integration test of the real refusal, not a description of one.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use cleanux_protocol::{Action, Request, Response, DROP_CACHES_PATH};

fn run_helper(input: &str) -> Output {
    let mut process = Command::new(env!("CARGO_BIN_EXE_cleanux-helper"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("could not start the helper");

    let _ = process
        .stdin
        .as_mut()
        .expect("stdin unavailable")
        .write_all(input.as_bytes());

    process
        .wait_with_output()
        .expect("waiting on helper failed")
}

#[test]
fn drop_page_cache_carries_no_fields_to_get_wrong() {
    assert!(
        Action::DropPageCache.validate().is_ok(),
        "a fieldless action must always pass validation"
    );
}

#[test]
fn drop_page_cache_names_itself_for_the_audit_trail() {
    assert_eq!(Action::DropPageCache.name(), "drop_page_cache");
}

#[test]
fn unprivileged_drop_page_cache_fails_structured_not_crashed() {
    // This test suite never runs as root (see /tests/phase-0's own isolation rule), so this
    // exercises the real, permission-denied path through the real helper binary — not a
    // simulation of one.
    let request = Request::new(Action::DropPageCache);
    let output = run_helper(&serde_json::to_string(&request).expect("must serialise"));

    let stdout = String::from_utf8_lossy(&output.stdout);
    let response: Response = serde_json::from_str(stdout.trim()).unwrap_or_else(|e| {
        panic!(
            "the helper must always reply with JSON, even on failure: {e}\nstdout: {stdout}\nstderr: {}",
            String::from_utf8_lossy(&output.stderr)
        )
    });

    match response {
        Response::Failed { reason } => assert!(
            reason.contains(DROP_CACHES_PATH),
            "the refusal must name the path it could not write to; got {reason:?}"
        ),
        other => panic!(
            "expected a structured failure (no root in this test environment), got {other:?}"
        ),
    }
}
