//! Phase 33 — the guards around the unified application uninstaller.
//!
//! Like `tests/phase-4/snap_guard.rs`, these launch the helper directly and **unprivileged**,
//! so every one of them exercises a refusal: nothing here can uninstall anything for real.
//! The successful path needs root, an interactive polkit prompt and a real package/snap/
//! flatpak to remove, so it belongs to the manual smoke test.
//!
//! The tests that matter most are the essential-package refusals: `bash` and `dpkg` are
//! `Essential: yes` on every Debian-derived system, so removing them must be refused by the
//! helper's own fresh re-read of `/var/lib/dpkg/status` — not by anything the app claimed.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use cleanux_protocol::{Action, Request, Response, EXIT_REJECTED};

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

fn dispatch(action: Action) -> Output {
    let request = Request::new(action);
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

// ---------------------------------------------------------------------------------------
// UninstallAptPackage
// ---------------------------------------------------------------------------------------

#[test]
fn apt_refuses_a_selector_that_could_be_read_as_a_flag() {
    assert_rejected(
        &dispatch(Action::UninstallAptPackage {
            selector: "--reinstall".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        }),
        "must start with",
    );
}

#[test]
fn apt_refuses_shell_metacharacters() {
    assert_rejected(
        &dispatch(Action::UninstallAptPackage {
            selector: "; rm -rf /".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        }),
        "must start with",
    );
}

#[test]
fn apt_refuses_an_empty_selector() {
    assert_rejected(
        &dispatch(Action::UninstallAptPackage {
            selector: String::new(),
            confirmed_removals: vec!["firefox".to_string()],
        }),
        "empty",
    );
}

#[test]
fn apt_refuses_an_essential_package() {
    // bash is Essential: yes on every Debian-derived system. The helper must refuse this by
    // re-reading /var/lib/dpkg/status itself, never by trusting the caller.
    let output = dispatch(Action::UninstallAptPackage {
        selector: "bash".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    });

    match response_of(&output) {
        Response::Rejected { reason } => assert!(
            reason.contains("essential") || reason.contains("Essential"),
            "the refusal must name the rule it applied; got {reason:?}"
        ),
        Response::Ok { result } => {
            panic!("CRITICAL: the helper accepted removing an essential package: {result:?}")
        }
        Response::Failed { reason } => panic!(
            "bash is always installed; a machine without it is not a valid test host: {reason:?}"
        ),
    }
}

#[test]
fn apt_refuses_a_required_priority_package() {
    // dpkg itself: Essential: yes AND Priority: required — belt and suspenders on the same
    // guard, but worth asserting on its own package.
    let output = dispatch(Action::UninstallAptPackage {
        selector: "dpkg".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    });

    assert!(
        !matches!(response_of(&output), Response::Ok { .. }),
        "dpkg must never be reported as successfully uninstalled"
    );
}

#[test]
fn apt_refuses_a_package_that_is_not_installed() {
    let output = dispatch(Action::UninstallAptPackage {
        selector: "this-package-definitely-does-not-exist-anywhere".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    });

    match response_of(&output) {
        Response::Rejected { reason } => assert!(
            reason.contains("not currently installed") || reason.contains("not installed"),
            "got {reason:?}"
        ),
        other => panic!("expected a rejection for a package that isn't installed, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------------------
// RemoveSnap
// ---------------------------------------------------------------------------------------

#[test]
fn snap_refuses_a_name_that_could_be_read_as_a_flag() {
    assert_rejected(
        &dispatch(Action::RemoveSnap {
            name: "--purge".to_string(),
        }),
        "must start with",
    );
}

#[test]
fn snap_refuses_shell_metacharacters() {
    assert_rejected(
        &dispatch(Action::RemoveSnap {
            name: "$(whoami)".to_string(),
        }),
        "must start with",
    );
}

#[test]
fn snap_refuses_an_uppercase_name() {
    // snapd names are lowercase only; validate_snap_name enforces this before the handler
    // ever runs, so this is caught at parse_request time, not inside remove_snap.
    assert_rejected(
        &dispatch(Action::RemoveSnap {
            name: "Firefox".to_string(),
        }),
        "must start with",
    );
}

#[test]
fn snap_refuses_an_empty_name() {
    assert_rejected(
        &dispatch(Action::RemoveSnap {
            name: String::new(),
        }),
        "empty",
    );
}

#[test]
fn snap_refuses_a_snap_that_is_not_installed() {
    let output = dispatch(Action::RemoveSnap {
        name: "thissnapdoesnotexist".to_string(),
    });

    match response_of(&output) {
        Response::Rejected { reason } => assert!(
            reason.contains("not an installed snap") || reason.contains("not installed"),
            "got {reason:?}"
        ),
        // A machine with no snapd at all cannot even list installed snaps — refusing to
        // act is still the correct outcome, but Ok never is.
        Response::Failed { reason } => assert!(reason.contains("snap"), "got {reason:?}"),
        Response::Ok { result } => panic!(
            "CRITICAL: the helper accepted removing a snap it never proved installed: {result:?}"
        ),
    }
}

// ---------------------------------------------------------------------------------------
// UninstallSystemFlatpak
// ---------------------------------------------------------------------------------------

#[test]
fn flatpak_refuses_a_flag_shaped_app_id() {
    assert_rejected(
        &dispatch(Action::UninstallSystemFlatpak {
            app_id: "--assumeyes".to_string(),
        }),
        "must start with",
    );
}

#[test]
fn flatpak_refuses_an_id_with_no_dot() {
    assert_rejected(
        &dispatch(Action::UninstallSystemFlatpak {
            app_id: "firefox".to_string(),
        }),
        "application id",
    );
}

#[test]
fn flatpak_refuses_an_empty_app_id() {
    assert_rejected(
        &dispatch(Action::UninstallSystemFlatpak {
            app_id: String::new(),
        }),
        "empty",
    );
}

#[test]
fn flatpak_refuses_an_app_that_is_not_installed() {
    let output = dispatch(Action::UninstallSystemFlatpak {
        app_id: "org.example.ThisAppDoesNotExist".to_string(),
    });

    match response_of(&output) {
        Response::Rejected { reason } => assert!(
            reason.contains("not installed"),
            "got {reason:?}"
        ),
        // A machine with no system-wide flatpak installation cannot list it at all —
        // refusing to act is still correct, but Ok never is.
        Response::Failed { reason } => assert!(reason.contains("flatpak"), "got {reason:?}"),
        Response::Ok { result } => panic!(
            "CRITICAL: the helper accepted uninstalling a flatpak it never proved installed: {result:?}"
        ),
    }
}

// ---------------------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------------------

#[test]
fn every_new_action_leaves_an_audit_trail() {
    let output = dispatch(Action::UninstallAptPackage {
        selector: "--reinstall".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    });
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
    for (action, name) in [
        (
            Action::UninstallAptPackage {
                selector: "bash".to_string(),
                confirmed_removals: vec!["firefox".to_string()],
            },
            "uninstall_apt_package",
        ),
        (
            Action::RemoveSnap {
                name: "thissnapdoesnotexist".to_string(),
            },
            "remove_snap",
        ),
        (
            Action::UninstallSystemFlatpak {
                app_id: "org.example.ThisAppDoesNotExist".to_string(),
            },
            "uninstall_system_flatpak",
        ),
    ] {
        let stderr = String::from_utf8_lossy(&dispatch(action).stderr).into_owned();
        assert!(
            stderr.contains(name),
            "a dispatched action must be named in the audit trail; got {stderr:?}"
        );
    }
}
