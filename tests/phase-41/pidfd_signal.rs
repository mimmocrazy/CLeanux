//! Phase 41 — `pidfd`-based signalling in `src-tauri/src/processes.rs`.
//!
//! `prompt_bug_audit.md` found that `terminate_own_process` read `/proc/<pid>/stat`, compared
//! its start time against what the caller saw, then signalled by bare pid number — a window in
//! which the pid could be recycled between the compare and the `kill(2)` call, sending the
//! signal to whatever new process now holds that number. `pidfd_open`/`pidfd_send_signal`,
//! ported verbatim from the already-correct privileged helper (`crates/cleanux-helper/src/
//! main.rs`), close it: the fd is opened *before* the start time is even read, pinning the
//! process's identity, and the signal is delivered *through that fd*, never by number again.
//!
//! Wired as a `#[path]`-embedded module in `processes.rs`, like `processes_tests.rs` already
//! is — not as a standalone `[[test]]` binary — because `terminate_own_process`, `pidfd_open`
//! and `current_uid` are private to that module and the `processes` module itself is not `pub`
//! (unlike `preferences`/`vitals`, nothing outside this crate needs to reach it).
//!
//! Every real-process test here spawns its own child (`sleep`/`true`) rather than touching an
//! unrelated process on the machine running the tests, per the project's isolation rule.

use cleanux_protocol::Signal;

use super::{current_uid, read_start_time, terminate_own_process, terminate_process};

#[test]
fn no_bare_kill_call_remains_in_this_module() {
    let source = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/processes.rs"))
        .expect("read processes.rs");

    assert!(
        !source.contains("libc::kill"),
        "terminate_own_process must signal through a pidfd, never by bare pid number again"
    );
}

#[test]
fn a_pid_below_the_minimum_is_refused_before_anything_is_touched() {
    let result = tauri::async_runtime::block_on(terminate_process(1, 0, current_uid(), false));

    assert!(result.is_err());
    assert!(
        result.unwrap_err().contains("refusing to signal pid"),
        "pid 1 (init) must never be reachable through this command"
    );
}

#[test]
fn a_process_that_no_longer_exists_reports_gone() {
    // A process that has already run to completion: by the time this reads it, `/proc/<pid>`
    // is gone (or, in the astronomically unlikely case the pid was already recycled, the start
    // time will not match anyway — either way this must not signal the wrong thing).
    let mut child = std::process::Command::new("true")
        .spawn()
        .expect("spawn `true`");
    let pid = child.id() as i32;
    child.wait().expect("wait for exit");

    let result = terminate_own_process(pid, 0, Signal::Term);

    assert!(result.is_err());
    assert!(
        result.unwrap_err().contains("no longer exists"),
        "an exited process must be reported gone, not silently signalled"
    );
}

#[test]
fn a_start_time_mismatch_refuses_the_signal_and_the_process_survives() {
    let mut child = std::process::Command::new("sleep")
        .arg("30")
        .spawn()
        .expect("spawn sleep");
    let pid = child.id() as i32;
    let actual_start_time = read_start_time(pid).expect("read start time");

    let result = terminate_own_process(pid, actual_start_time + 1, Signal::Term);

    assert!(result.is_err());
    assert!(
        result.unwrap_err().contains("reused"),
        "a start-time mismatch must be reported as a possible pid reuse"
    );
    assert!(
        child.try_wait().expect("poll child").is_none(),
        "a refused request must never reach the process"
    );

    child.kill().ok();
    child.wait().ok();
}

#[test]
fn a_self_spawned_process_is_really_terminated() {
    let mut child = std::process::Command::new("sleep")
        .arg("30")
        .spawn()
        .expect("spawn sleep");
    let pid = child.id() as i32;
    let actual_start_time = read_start_time(pid).expect("read start time");

    let result = terminate_own_process(pid, actual_start_time, Signal::Term);
    assert!(result.is_ok(), "{result:?}");

    let status = child.wait().expect("the process must actually exit");
    assert!(
        !status.success(),
        "sleep was signalled, not left to finish on its own"
    );
}
