//! Phase 7 — the guards around identifying socket holders.
//!
//! These launch the helper directly and **unprivileged**. Almost every one is a refusal
//! decided before anything under `/proc` is opened, which is what keeps them independent of
//! the machine running them.
//!
//! Two tests do reach `/proc/net`, and it is worth being explicit about why that does not
//! break the project's isolation rule: this action is read-only by construction — it opens no
//! socket, spawns no process and writes nothing — and both assertions hold on any Linux
//! machine, because an inode of `u64::MAX` is not a live socket anywhere. The privileged
//! path, where the walk actually names another user's process, needs a real polkit prompt and
//! belongs to the manual smoke test, as every success path since Phase 1 does.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use cleanux_protocol::{
    Action, ActionResult, Request, Response, EXIT_REJECTED, MAX_IDENTIFY_INODES,
};

fn run_helper(input: &str) -> Output {
    let mut process = Command::new(env!("CARGO_BIN_EXE_cleanux-helper"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("could not start the helper");

    // A broken pipe on an oversized request is the bound working, not a broken test.
    let _ = process
        .stdin
        .as_mut()
        .expect("stdin unavailable")
        .write_all(input.as_bytes());

    process
        .wait_with_output()
        .expect("waiting on helper failed")
}

fn identify(inodes: Vec<u64>) -> Output {
    let request = Request::new(Action::IdentifySockets { inodes });
    run_helper(&serde_json::to_string(&request).expect("must serialise"))
}

fn assert_rejected(output: &Output, expect_in_reason: &str) {
    assert_eq!(
        output.status.code(),
        Some(EXIT_REJECTED),
        "must be a structured rejection, not a crash: {}",
        String::from_utf8_lossy(&output.stderr)
    );

    let stdout = String::from_utf8_lossy(&output.stdout);
    let response: Response = serde_json::from_str(stdout.trim())
        .unwrap_or_else(|e| panic!("the helper must always reply with JSON: {e}\n{stdout}"));

    match response {
        Response::Rejected { reason } => assert!(
            reason.contains(expect_in_reason),
            "the refusal must explain itself; wanted {expect_in_reason:?}, got {reason:?}"
        ),
        other => panic!("expected a rejection, got {other:?}"),
    }
}

fn ok_result(output: &Output) -> ActionResult {
    let stdout = String::from_utf8_lossy(&output.stdout);
    match serde_json::from_str::<Response>(stdout.trim()) {
        Ok(Response::Ok { result }) => result,
        other => panic!("expected a successful response, got {other:?}\n{stdout}"),
    }
}

#[test]
fn an_empty_list_is_refused_rather_than_treated_as_identify_everything() {
    // An omitted argument must never widen what a privileged action does. This is the same
    // rule that keeps an empty upgrade list from becoming "upgrade all".
    assert_rejected(&identify(vec![]), "no socket inodes given to identify");
}

#[test]
fn more_inodes_than_the_cap_are_refused() {
    let many: Vec<u64> = (1..=(MAX_IDENTIFY_INODES as u64 + 1)).collect();
    assert_rejected(&identify(many), "too many");
}

#[test]
fn exactly_the_cap_is_not_refused_by_the_bound() {
    // The counterweight: a bound that refuses the largest legitimate request is a bug, not
    // extra safety. Checked on the request rather than by running the helper.
    let at_cap: Vec<u64> = (1..=(MAX_IDENTIFY_INODES as u64)).collect();
    assert!(Action::IdentifySockets { inodes: at_cap }
        .validate()
        .is_ok());
}

#[test]
fn inode_zero_is_refused() {
    // No socket has inode 0 — it is what an unset field looks like, and it is also what the
    // kernel writes for an ownerless TIME_WAIT remnant. Neither is something to ask about.
    assert_rejected(&identify(vec![0]), "not a socket inode");
    assert_rejected(&identify(vec![53180, 0]), "not a socket inode");
}

#[test]
fn an_inode_that_is_not_a_live_socket_is_answered_with_nothing() {
    // The guard that keeps this from becoming a general inode probe running as root: the
    // helper re-derives the live socket set from /proc/net itself and drops anything absent
    // from it. u64::MAX is not a socket on any machine.
    let output = identify(vec![u64::MAX, u64::MAX - 1]);

    match ok_result(&output) {
        ActionResult::SocketsIdentified {
            requested,
            holders,
            truncated,
        } => {
            assert_eq!(requested, 2, "the count asked for is reported back");
            assert!(
                holders.is_empty(),
                "nothing may be returned for an inode that is not a live socket: {holders:?}"
            );
            assert!(!truncated, "two inodes never hits any bound");
        }
        other => panic!("expected SocketsIdentified, got {other:?}"),
    }
}

#[test]
fn no_response_ever_carries_a_command_line() {
    // The narrowing that costs the feature something: `cmdline` would name the process more
    // usefully and would leak whatever another user passed on their command line. It is
    // absent from the wire type, and this asserts the wire really is that shape.
    let output = identify(vec![u64::MAX]);
    let stdout = String::from_utf8_lossy(&output.stdout);

    assert!(
        !stdout.contains("cmdline"),
        "the response must not carry a command line: {stdout}"
    );

    let serialised = serde_json::to_string(&ActionResult::SocketsIdentified {
        requested: 1,
        holders: vec![cleanux_protocol::IdentifiedSocket {
            inode: 53180,
            pid: 2000,
            comm: "python3".to_string(),
            start_time: 4500,
        }],
        truncated: false,
    })
    .expect("must serialise");

    assert!(!serialised.contains("cmdline"));
    assert!(serialised.contains("comm"));
    assert!(
        serialised.contains("start_time"),
        "needed for the kill guard"
    );
}

#[test]
fn the_audit_trail_says_how_many_were_asked_for_and_how_many_resolved() {
    let output = identify(vec![u64::MAX]);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert!(
        stderr.contains("identify_sockets"),
        "the action must be named in the trail: {stderr:?}"
    );
    assert!(
        stderr.contains("IDENTIFYING") && stderr.contains("IDENTIFIED"),
        "both counts must appear: {stderr:?}"
    );
}

#[test]
fn a_refusal_leaves_an_audit_trail_and_names_no_action_as_attempted() {
    let output = identify(vec![]);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert!(stderr.contains("REJECTED"), "{stderr:?}");
    assert!(
        !stderr.contains("IDENTIFYING"),
        "nothing may be recorded as attempted when nothing was: {stderr:?}"
    );
}

#[test]
fn an_oversized_request_is_refused_without_being_parsed() {
    let request = Request::new(Action::IdentifySockets {
        inodes: (1..=100_000).collect(),
    });
    let payload = serde_json::to_string(&request).expect("must serialise");
    assert!(payload.len() > cleanux_protocol::MAX_REQUEST_BYTES);

    let output = run_helper(&payload);

    assert_ne!(output.status.code(), Some(0), "must not succeed");
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(
        !stdout.contains("\"ok\""),
        "an oversized request must never be acted on: {stdout}"
    );
}

#[test]
fn the_action_is_named_the_same_way_everywhere() {
    assert_eq!(
        Action::IdentifySockets { inodes: vec![1] }.name(),
        "identify_sockets"
    );
}
