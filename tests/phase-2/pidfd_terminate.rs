//! Phase 2 — the successful path through the `pidfd`-based terminate guard.
//!
//! `tests/phase-1/terminate_guard.rs` deliberately never signals a real process: everything
//! in it is a pid the test does not own, so only refusals are covered there. This file signals
//! a process the test spawned itself and owns — safe to automate, and worth its own check now
//! that `terminate()` signals through a `pidfd` rather than `libc::kill(pid, ...)` directly.
//! The refusal paths (reused pid, missing start time, already-gone process) are unchanged and
//! stay covered by the phase-1 file; this file only exercises the path that actually delivers
//! a signal.

use std::io::Write;
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

use cleanux_protocol::{Action, Request, Response, Signal};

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

/// Mirrors `cleanux_helper::read_start_time`: field 22 of `/proc/<pid>/stat`, scanned past
/// the last `)` since `comm` may contain spaces. Duplicated here rather than shared, matching
/// how this test suite already keeps each file self-contained.
fn read_start_time(pid: i32) -> u64 {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat"))
        .unwrap_or_else(|e| panic!("could not read /proc/{pid}/stat: {e}"));
    let after_comm = &stat[stat.rfind(')').expect("no comm field in /proc/pid/stat") + 1..];
    after_comm
        .split_whitespace()
        .nth(19)
        .and_then(|field| field.parse().ok())
        .expect("could not parse start time")
}

#[test]
fn terminates_a_process_the_test_owns() {
    // A disposable child, owned by the same uid running the test — the one case where
    // actually signalling something is safe to automate.
    let mut child = Command::new("sleep")
        .arg("30")
        .spawn()
        .expect("could not spawn the disposable child process");
    let pid = child.id() as i32;
    let start_time = read_start_time(pid);

    let output = run_helper(&request(Action::TerminateProcess {
        pid,
        signal: Signal::Term,
        start_time,
    }));

    match response_from(&output) {
        Response::Ok {
            result: cleanux_protocol::ActionResult::Signalled { pid: signalled_pid },
        } => assert_eq!(signalled_pid, pid),
        other => {
            let _ = child.kill();
            panic!("expected the signal to be delivered, got {other:?}");
        }
    }

    let deadline = Instant::now() + Duration::from_secs(5);
    let exited = loop {
        match child.try_wait() {
            Ok(Some(_)) => break true,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            Ok(None) => break false,
            Err(e) => panic!("could not poll the child process: {e}"),
        }
    };

    if !exited {
        let _ = child.kill();
    }
    assert!(exited, "the child process was still running after SIGTERM");
}
