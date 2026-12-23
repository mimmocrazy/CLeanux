//! Phase 23D — `Holder.exe`.
//!
//! `Holder.exe` reuses `cleanux-procs`'s already fixture-tested `ProcSource::exe` (see
//! `tests/phase-1/grouping.rs`'s `init.exe.is_none()` for the "unreadable /proc/<pid>/exe"
//! case), so there is nothing new to fixture-test here about *how* the path is read. What is
//! new is that `Holder` now serialises it.
//!
//! This file used to also guard that `cmdline` was read nowhere in `cleanux-net` at all —
//! Phase 24D deliberately narrowed that rule rather than keeping it absolute: `Holder` now
//! carries `cmdline` for the current user's own processes, on the same permission boundary
//! that already gated `exe`. The guard that still needs to hold — that a command line is
//! never read for a process the caller does not own, i.e. never through the privileged helper
//! — moved to `tests/phase-24d/cmdline_boundary.rs`, since that boundary lives in
//! `crates/cleanux-helper`/`crates/cleanux-protocol`, not here.

use std::path::PathBuf;

use cleanux_net::Holder;

fn holder(exe: Option<&str>) -> Holder {
    Holder {
        pid: 4242,
        comm: "sshd".to_string(),
        start_time: 9001,
        exe: exe.map(PathBuf::from),
        cmdline: Vec::new(),
    }
}

#[test]
fn a_known_exe_serialises_as_its_path() {
    let json = serde_json::to_value(holder(Some("/usr/sbin/sshd"))).expect("serialises");
    assert_eq!(json["exe"], "/usr/sbin/sshd");
}

#[test]
fn an_unreadable_exe_serialises_as_null_never_a_guess() {
    let json = serde_json::to_value(holder(None)).expect("serialises");
    assert!(json["exe"].is_null());
}
