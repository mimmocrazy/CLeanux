//! Phase 4 — the guards around removing snap revisions.
//!
//! These launch the helper directly and **unprivileged**, so every one of them exercises a
//! refusal: nothing here can remove anything for real. The successful path needs root, an
//! interactive polkit prompt and a live snapd, so it belongs to the manual smoke test —
//! exactly as Phase 1 leaves the successful kill, Phase 2 the successful delete and Phase 3
//! the successful purge to a human.
//!
//! The test that matters most is [`refuses_an_active_revision`]: removing the revision the
//! user is currently running is the worst thing this feature could do.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use cleanux_protocol::{Action, Request, Response, EXIT_REJECTED, MAX_SNAP_REVISIONS};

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

fn remove(revisions: &[&str]) -> Output {
    let request = Request::new(Action::RemoveSnapRevisions {
        revisions: revisions.iter().map(|s| s.to_string()).collect(),
    });
    run_helper(&serde_json::to_string(&request).expect("must serialise"))
}

fn response_of(output: &Output) -> Response {
    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str(stdout.trim())
        .unwrap_or_else(|e| panic!("the helper must always reply with JSON: {e}\n{stdout}"))
}

fn assert_rejected(output: &Output, expect_in_reason: &str) {
    assert_eq!(
        output.status.code(),
        Some(EXIT_REJECTED),
        "must be a structured rejection, not a crash"
    );
    match response_of(output) {
        Response::Rejected { reason } => assert!(
            reason.contains(expect_in_reason),
            "the refusal must explain itself; got {reason:?}"
        ),
        other => panic!("expected a rejection, got {other:?}"),
    }
}

#[test]
fn refuses_a_selector_that_could_be_read_as_a_flag() {
    assert_rejected(&remove(&["--force-remove:1"]), "must start with");
}

#[test]
fn refuses_shell_metacharacters() {
    assert_rejected(&remove(&["; rm -rf /:1"]), "must start with");
    assert_rejected(&remove(&["$(whoami):1"]), "must start with");
}

#[test]
fn refuses_a_bare_name_with_no_revision() {
    // Without a revision `snap remove` takes the snap and the user's data with it.
    assert_rejected(&remove(&["firefox"]), "revision is required");
}

#[test]
fn refuses_an_empty_request() {
    assert_rejected(&remove(&[]), "no snap revisions");
}

#[test]
fn refuses_more_revisions_than_the_limit() {
    let selectors: Vec<String> = (0..=MAX_SNAP_REVISIONS)
        .map(|n| format!("app{n}:1"))
        .collect();
    let borrowed: Vec<&str> = selectors.iter().map(String::as_str).collect();
    assert_rejected(&remove(&borrowed), "too many");
}

#[test]
fn one_bad_selector_refuses_the_whole_request() {
    // Not "skip the bad one and proceed": a request that is wrong about one revision has
    // not earned trust about the others.
    assert_rejected(&remove(&["brave:658", "-rf:1"]), "must start with");
}

#[test]
fn refuses_an_active_revision() {
    // The load-bearing test. `snapd` is always installed and always active where snapd runs
    // at all, so asking to remove it must be refused by the helper's own re-derivation of
    // the disabled set — not by anything the app claimed.
    let output = remove(&["snapd:1"]);

    match response_of(&output) {
        Response::Rejected { reason } => assert!(
            reason.contains("disabled"),
            "the refusal must name the rule it applied; got {reason:?}"
        ),
        // On a machine with no snapd the guard cannot run at all, and refusing to act is
        // the correct outcome. What must never happen is Ok.
        Response::Failed { reason } => assert!(
            reason.contains("snap"),
            "a machine without snap must fail cleanly; got {reason:?}"
        ),
        Response::Ok { result } => panic!(
            "CRITICAL: the helper accepted removing a revision it never proved disabled: {result:?}"
        ),
    }
}

#[test]
fn refuses_a_revision_that_does_not_exist() {
    let output = remove(&["thissnapdoesnotexist:999999"]);
    assert!(
        !matches!(response_of(&output), Response::Ok { .. }),
        "a revision that is not installed must never be accepted"
    );
}

#[test]
fn the_flatpak_action_never_succeeds_unprivileged() {
    // It takes no arguments, so there is nothing to reject before acting; what must hold is
    // that an unprivileged invocation cannot actually clean the system installation.
    let request = Request::new(Action::CleanSystemFlatpak);
    let output = run_helper(&serde_json::to_string(&request).expect("must serialise"));

    match response_of(&output) {
        Response::Failed { .. } | Response::Rejected { .. } => {}
        Response::Ok { result } => {
            // The one acceptable success: flatpak ran, found nothing unused, removed
            // nothing. An unprivileged process cannot write to /var/lib/flatpak, so a
            // non-empty removal here would mean the guard is not what it claims.
            let json = serde_json::to_string(&result).expect("must serialise");
            assert!(
                json.contains("\"removed\":[]"),
                "an unprivileged run must not report having removed anything: {json}"
            );
        }
    }
}

#[test]
fn every_refusal_leaves_an_audit_trail() {
    let output = remove(&["-rf:1"]);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert!(
        stderr.contains("REFUSED") || stderr.contains("REJECTED"),
        "a refusal must be recorded, not just returned; got {stderr:?}"
    );
    assert!(
        stderr.contains("effective_uid="),
        "the audit line must record who asked; got {stderr:?}"
    );

    // A malformed selector is refused during parsing, before the action is named — so the
    // action name only appears once the request was well-formed enough to dispatch.
    let named = String::from_utf8_lossy(&remove(&["snapd:1"]).stderr).into_owned();
    assert!(
        named.contains("remove_snap_revisions"),
        "a dispatched action must be named in the audit trail; got {named:?}"
    );
}
