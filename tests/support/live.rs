//! Opt-in for the handful of tests that talk to the machine they are running on.
//!
//! CLAUDE.md's isolation rule is not negotiable: a test that touches the filesystem, dpkg,
//! systemd or the network works on fixtures, never on the real system. One test predates that
//! rule being enforced — `tests/phase-5/unit_guard.rs` asks the helper to disable a real unit,
//! which reaches `systemctl` and makes systemd raise a polkit dialog on the developer's own
//! desktop. It is also the slowest test in the suite by a factor of five.
//!
//! It is not deleted, because it is a real counterweight: it proves the name guards are not so
//! broad that nothing is ever changeable. It is opted into instead, so `make check` never asks
//! for a password and `make check-live` still runs it.
//!
//! The decision is split in two on purpose. `enabled_by` is a pure function of the variable's
//! value and can be tested without touching the process environment — which matters, because
//! `set_var` in one test is visible to every other test in the same binary.
#![allow(dead_code)]

/// The variable that opts a test into talking to the real systemd.
pub const LIVE_SYSTEMD: &str = "CLEANUX_LIVE_SYSTEMD";

/// Whether an opt-in variable's value enables the test it guards.
///
/// Exactly `1` enables it. Not "any value set", because `CLEANUX_LIVE_SYSTEMD=0` is something a
/// person writes when they mean *off*, and a guard that reads it as *on* is a guard that raises
/// the dialog it exists to prevent.
pub fn enabled_by(value: Option<&str>) -> bool {
    value == Some("1")
}

/// Whether tests that reach the real systemd may run.
pub fn live_systemd() -> bool {
    enabled_by(std::env::var(LIVE_SYSTEMD).ok().as_deref())
}

/// Says on stderr why a test did nothing.
///
/// A skipped test that stays silent is a test nobody remembers exists, and this one is the only
/// coverage of the successful validation path.
pub fn skipped(test: &str, variable: &str) {
    eprintln!(
        "skipped {test}: set {variable}=1 to run it against the real system (make check-live)"
    );
}
