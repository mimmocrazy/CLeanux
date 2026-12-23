//! Phase 63 — the real helper binary, unprivileged, against requests it must refuse.
//!
//! Nothing here can uninstall anything: apt is only ever asked to simulate, and an unprivileged
//! process could not go further.

use std::io::Write;
use std::process::{Command, Stdio};

use cleanux_protocol::{Action, Request, Response};

fn send(json: &str) -> Response {
    let mut process = Command::new(env!("CARGO_BIN_EXE_cleanux-helper"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("could not start the helper");
    process
        .stdin
        .take()
        .unwrap()
        .write_all(json.as_bytes())
        .unwrap();
    let output = process.wait_with_output().unwrap();
    serde_json::from_slice(&output.stdout).expect("the helper always answers with JSON")
}

fn refusal(json: &str) -> String {
    match send(json) {
        Response::Rejected { reason } => reason,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

#[test]
fn an_uninstall_without_a_confirmed_list_is_refused() {
    let request = Request::new(Action::UninstallAptPackage {
        selector: "yelp".to_string(),
        confirmed_removals: vec![],
    });
    let reason = refusal(&serde_json::to_string(&request).unwrap());
    assert!(reason.contains("no confirmed removals"), "{reason}");
}

#[test]
fn a_request_from_the_previous_protocol_is_refused() {
    let reason = refusal(
        r#"{"protocol_version":1,"action":"uninstall_apt_package","selector":"yelp","confirmed_removals":["yelp"]}"#,
    );
    assert!(reason.contains("protocol version"), "{reason}");
}

/// `/dev/full` refuses every write, like a pipe whose reader has gone. The audit line that fails
/// here used to panic the helper, which in a longer operation meant stopping halfway.
#[test]
fn a_caller_that_stops_listening_does_not_stop_the_helper() {
    let full = || {
        std::fs::File::options()
            .write(true)
            .open("/dev/full")
            .unwrap()
    };
    let run = |stdout: Stdio| {
        let mut process = Command::new(env!("CARGO_BIN_EXE_cleanux-helper"))
            .stdin(Stdio::piped())
            .stdout(stdout)
            .stderr(full())
            .spawn()
            .unwrap();
        let ping = br#"{"protocol_version":2,"action":"ping","echo":"still here"}"#;
        process.stdin.take().unwrap().write_all(ping).unwrap();
        process.wait_with_output().unwrap()
    };

    let output = run(Stdio::piped());
    assert!(output.status.success(), "{:?}", output.status);
    assert!(String::from_utf8_lossy(&output.stdout).contains("still here"));
    assert!(run(full().into()).status.success());
}
