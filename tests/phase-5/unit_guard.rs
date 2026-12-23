//! Phase 5 — the guards around enabling and disabling a system unit.
//!
//! These launch the helper directly and **unprivileged**, so every one of them exercises a
//! refusal. The successful path needs root, a polkit prompt and a live systemd, and belongs
//! to the manual smoke test — as the successful kill, delete, purge and snap removal do in
//! the phases before this one.
//!
//! Everything here that runs by default is refused *before* `systemctl` is reached, so no test
//! in this file depends on the state of the machine running it. The single exception —
//! `a_valid_ordinary_unit_gets_past_validation_and_is_decided_by_systemd` — is opted into with
//! `CLEANUX_LIVE_SYSTEMD=1`; see `tests/support/live.rs`.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use cleanux_protocol::{Action, Request, Response, EXIT_REJECTED, MAX_UNIT_NAME_LEN};

#[path = "../support/live.rs"]
mod live;

fn run_helper(input: &str) -> Output {
    let mut process = Command::new(env!("CARGO_BIN_EXE_cleanux-helper"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("could not start the helper");

    // A write error is not a failure here: on an oversized request the helper stops reading
    // at its own limit and exits, closing the pipe while the test is still writing. That
    // broken pipe *is* the bound working, so it must not be mistaken for a broken test.
    let _ = process
        .stdin
        .as_mut()
        .expect("stdin unavailable")
        .write_all(input.as_bytes());

    process
        .wait_with_output()
        .expect("waiting on helper failed")
}

fn change(unit: &str, enabled: bool) -> Output {
    let request = Request::new(Action::SetSystemUnitEnabled {
        unit: unit.to_string(),
        enabled,
    });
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

#[test]
fn refuses_every_protected_unit_in_both_directions() {
    // The list is not advisory. Whichever way the switch is thrown, these are refused.
    for unit in [
        "dbus.service",
        "polkit.service",
        "systemd-logind.service",
        "systemd-journald.service",
        "NetworkManager.service",
        "gdm.service",
        "ssh.service",
        "snapd.service",
    ] {
        assert_rejected(&change(unit, false), "will not change it from a list");
        assert_rejected(&change(unit, true), "will not change it from a list");
    }
}

#[test]
fn a_protected_unit_reached_through_its_alias_is_refused_by_name_too() {
    // `/etc/systemd/system/display-manager.service` is a symlink; `systemctl show` on it
    // answers `Id=gdm.service`. It is on the list under its own name so it never reaches
    // systemd at all — and the helper checks the resolved `Id` as well, which is what stops
    // an alias the list has not heard of. See `the_resolved_id_is_what_the_second_check_sees`
    // in the helper's own unit tests for that half.
    assert_rejected(
        &change("display-manager.service", false),
        "will not change it from a list",
    );
}

#[test]
fn a_protected_unit_named_in_a_different_case_is_still_refused() {
    // The protected list is matched case-insensitively on the unit's stem, so a different
    // spelling of the name does not get past it.
    assert_rejected(&change("DBUS.service", false), "will not change it");

    // The *suffix* is a different matter: systemd's unit types are case-sensitive, so
    // `.SERVICE` is not a unit type at all and the type guard refuses it before the list is
    // ever consulted. Refused either way — recorded here with the reason it is actually
    // refused for, rather than the one it looks like it should have.
    assert_rejected(
        &change("NetworkManager.SERVICE", false),
        ".service or .timer",
    );
}

#[test]
fn a_protected_template_is_refused_through_any_instance() {
    assert_rejected(&change("getty@tty3.service", false), "will not change it");
    assert_rejected(&change("user@1000.service", false), "will not change it");
}

#[test]
fn the_refusal_names_the_command_the_user_can_run_themselves() {
    // CLeanux declines to do this from a list. It does not pretend the machine forbids it,
    // and it does not leave the user guessing how to proceed if they really mean it.
    let output = change("dbus.service", false);
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(
        stdout.contains("sudo systemctl disable dbus.service"),
        "the manual command must be named: {stdout}"
    );
}

#[test]
fn refuses_a_name_that_could_be_read_as_a_flag() {
    assert_rejected(&change("--now.service", false), "must start with");
    assert_rejected(&change("-f.service", true), "must start with");
}

#[test]
fn refuses_a_path_instead_of_a_name() {
    assert_rejected(
        &change("/usr/lib/systemd/system/cups.service", false),
        "must start with",
    );
    assert_rejected(
        &change("../../etc/passwd.service", false),
        "must start with",
    );
}

#[test]
fn refuses_a_unit_type_this_action_has_no_business_touching() {
    // The suffix requirement is doing real work: mounts, swaps, devices and slices are ruled
    // out by construction rather than by a list of names to avoid.
    for unit in [
        "home.mount",
        "swapfile.swap",
        "user.slice",
        "dev-sda1.device",
        "cups.socket",
    ] {
        assert_rejected(&change(unit, false), ".service or .timer");
    }
}

#[test]
fn refuses_a_bare_template() {
    assert_rejected(&change("autovt@.service", true), "template");
}

#[test]
fn refuses_an_over_long_name() {
    let long = format!("{}.service", "a".repeat(MAX_UNIT_NAME_LEN));
    assert_rejected(&change(&long, false), "too long");
}

#[test]
fn refuses_an_empty_name() {
    assert_rejected(&change("", false), "empty");
}

#[test]
fn refuses_shell_metacharacters_and_separators() {
    for unit in [
        "cups.service; reboot",
        "$(reboot).service",
        "`reboot`.service",
        "cups.service\nssh.service",
        "cups.service ssh.service",
        "cups.service|tee.service",
    ] {
        let output = change(unit, false);
        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "{unit:?} must be refused"
        );
    }
}

#[test]
fn refuses_a_backslash_escape() {
    assert_rejected(&change("dev-disk\\x2dby.service", false), "backslash");
}

#[test]
fn an_oversized_request_is_refused_without_being_parsed() {
    // The helper runs as root and must not be talked into unbounded allocation by a caller
    // that has already got as far as its stdin.
    let request = Request::new(Action::SetSystemUnitEnabled {
        unit: "a".repeat(200_000),
        enabled: false,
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
fn every_refusal_leaves_an_audit_trail() {
    // The helper writes its audit line to stderr as well as the journal, so an unprivileged
    // run can check that a refusal is recorded rather than silently swallowed.
    let output = change("dbus.service", false);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert!(
        stderr.contains("dbus.service"),
        "the refused unit must appear in the audit trail: {stderr:?}"
    );
    assert!(
        stderr.contains("REFUSED") || stderr.contains("REJECTED"),
        "the outcome must appear in the audit trail: {stderr:?}"
    );
}

#[test]
fn a_valid_ordinary_unit_gets_past_validation_and_is_decided_by_systemd() {
    // The counterweight to every test above: the guards must not be so broad that nothing is
    // ever changeable. Unprivileged, this cannot succeed — but it must fail for a reason
    // about privilege or state, never because the name was rejected.
    //
    // Opt-in, because "past validation" means the helper really does run
    // `systemctl disable cups.service`. systemd answers that over D-Bus to PID 1, which raises
    // the polkit action `org.freedesktop.systemd1.manage-unit-files` — a password dialog on the
    // developer's own desktop in the middle of `make check`, and a real `cups` genuinely
    // disabled if anybody ever typed it. Phase 22A moved it behind `CLEANUX_LIVE_SYSTEMD=1`;
    // `make check-live` is what runs it.
    if !live::live_systemd() {
        live::skipped(
            "a_valid_ordinary_unit_gets_past_validation_and_is_decided_by_systemd",
            live::LIVE_SYSTEMD,
        );
        return;
    }

    let output = change("cups.service", false);
    let stdout = String::from_utf8_lossy(&output.stdout);

    for validation_message in [
        "must start with",
        ".service or .timer",
        "will not change it from a list",
        "too long",
        "backslash",
        "template",
    ] {
        assert!(
            !stdout.contains(validation_message),
            "cups.service must pass name validation; got {stdout}"
        );
    }
}
