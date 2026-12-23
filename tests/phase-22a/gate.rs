//! Phase 22A — the opt-in that keeps `make check` away from the real system.
//!
//! The thing being tested is small, and that is the point: it decides whether a test is allowed
//! to make systemd raise a polkit dialog on somebody's desktop. A guard that gets "is this set?"
//! subtly wrong is a guard that does nothing, and nobody would notice until the password prompt
//! came back.
//!
//! Every case here goes through `enabled_by`, which takes the variable's value as an argument
//! rather than reading the environment. Tests in one binary share one process: a `set_var` here
//! would be visible to whatever else nextest happened to schedule alongside it, which is exactly
//! the class of cross-test influence this phase exists to remove.

#[path = "../support/live.rs"]
mod live;

#[test]
fn unset_means_off() {
    // The default, and the one that matters: an ordinary `make check` on any machine, and CI,
    // where nobody is there to answer a dialog.
    assert!(!live::enabled_by(None));
}

#[test]
fn exactly_one_turns_it_on() {
    assert!(live::enabled_by(Some("1")));
}

#[test]
fn zero_means_off_rather_than_set() {
    // `CLEANUX_LIVE_SYSTEMD=0` is what somebody writes when they mean *off*. A guard that only
    // asks whether the variable exists reads that as *on* and raises the dialog anyway.
    assert!(!live::enabled_by(Some("0")));
}

#[test]
fn a_value_that_is_not_one_means_off() {
    // No truthiness. There is one spelling of yes, so a typo fails safe instead of arming a
    // test that touches the machine.
    for value in ["", "true", "yes", "on", "11", " 1", "1 ", "TRUE"] {
        assert!(
            !live::enabled_by(Some(value)),
            "{value:?} must not enable a live-system test"
        );
    }
}

#[test]
fn the_variable_is_named_once() {
    // Both the gate and its message read this constant, so a rename cannot leave the guard
    // checking one variable while the skip message tells the reader to set another.
    assert_eq!(live::LIVE_SYSTEMD, "CLEANUX_LIVE_SYSTEMD");
}

#[test]
fn the_live_reader_agrees_with_the_pure_decision() {
    // The wrapper is the only part that touches the process environment; this pins that it adds
    // no policy of its own beyond reading the variable named above.
    let expected = live::enabled_by(std::env::var(live::LIVE_SYSTEMD).ok().as_deref());
    assert_eq!(live::live_systemd(), expected);
}
