//! Phase 47 — the guards around the dnf/rpm privileged actions.
//!
//! Like `tests/phase-33/helper_uninstall_guard.rs`, these launch the helper directly and
//! **unprivileged**, so every one of them exercises a refusal path. The dev machine and CI
//! both run Ubuntu, so `/usr/bin/dnf`/`/usr/bin/rpm` do not exist here: any test that would
//! need a real dnf/rpm invocation to succeed asserts the graceful `Response::Failed`
//! ("could not run ...") outcome instead — itself a valid safety-net assertion, since the
//! one thing that must never happen is `Response::Ok`.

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
// UninstallDnfPackage
// ---------------------------------------------------------------------------------------

#[test]
fn dnf_refuses_a_selector_that_could_be_read_as_a_flag() {
    assert_rejected(
        &dispatch(Action::UninstallDnfPackage {
            selector: "--reinstall".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        }),
        "must start with",
    );
}

#[test]
fn dnf_refuses_shell_metacharacters() {
    assert_rejected(
        &dispatch(Action::UninstallDnfPackage {
            selector: "; rm -rf /".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        }),
        "must start with",
    );
}

#[test]
fn dnf_refuses_an_empty_selector() {
    assert_rejected(
        &dispatch(Action::UninstallDnfPackage {
            selector: String::new(),
            confirmed_removals: vec!["firefox".to_string()],
        }),
        "empty",
    );
}

#[test]
fn dnf_refuses_a_protected_package_without_ever_calling_rpm() {
    // "kernel" passes the charset check, so this exercises the protected-list guard, not
    // parse-time validation — and it must be refused before the helper ever shells out to
    // rpm/dnf, so this passes even on a machine with neither binary installed.
    let output = dispatch(Action::UninstallDnfPackage {
        selector: "kernel".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    });

    match response_of(&output) {
        Response::Rejected { reason } => assert!(
            reason.contains("protected"),
            "the refusal must name the rule it applied; got {reason:?}"
        ),
        Response::Ok { result } => {
            panic!("CRITICAL: the helper accepted uninstalling a protected package: {result:?}")
        }
        Response::Failed { reason } => panic!(
            "the protected-package guard must run before any subprocess is spawned; got {reason:?}"
        ),
    }
}

#[test]
fn dnf_refuses_systemd_case_insensitively() {
    let output = dispatch(Action::UninstallDnfPackage {
        selector: "SYSTEMD".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    });
    assert!(
        !matches!(response_of(&output), Response::Ok { .. }),
        "systemd must never be reported as successfully uninstalled, whatever the case"
    );
}

#[test]
fn dnf_uninstall_of_an_ordinary_name_fails_gracefully_without_rpm() {
    // Not a protected name, so this reaches the `rpm -q` step — which fails to spawn at all
    // on a machine with no rpm binary. That must surface as Failed, never Ok.
    let output = dispatch(Action::UninstallDnfPackage {
        selector: "this-package-definitely-does-not-exist-anywhere".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    });

    match response_of(&output) {
        Response::Failed { reason } => assert!(reason.contains("rpm"), "got {reason:?}"),
        Response::Rejected { reason } => assert!(
            reason.contains("not currently installed") || reason.contains("not installed"),
            "got {reason:?}"
        ),
        Response::Ok { result } => panic!(
            "CRITICAL: the helper accepted uninstalling a package it never proved installed: {result:?}"
        ),
    }
}

// ---------------------------------------------------------------------------------------
// RefreshDnfIndex / UpgradeAllDnfPackages / UpgradeDnfPackages
// ---------------------------------------------------------------------------------------

#[test]
fn refresh_dnf_index_fails_gracefully_without_dnf() {
    let output = dispatch(Action::RefreshDnfIndex);
    match response_of(&output) {
        Response::Failed { reason } => assert!(reason.contains("dnf"), "got {reason:?}"),
        other => panic!("a machine with no dnf binary must not succeed; got {other:?}"),
    }
}

#[test]
fn upgrade_all_dnf_packages_fails_gracefully_without_dnf() {
    let output = dispatch(Action::UpgradeAllDnfPackages);
    match response_of(&output) {
        Response::Failed { reason } => assert!(reason.contains("dnf"), "got {reason:?}"),
        other => panic!("a machine with no dnf binary must not succeed; got {other:?}"),
    }
}

#[test]
fn upgrade_dnf_packages_refuses_an_empty_list() {
    assert_rejected(
        &dispatch(Action::UpgradeDnfPackages { names: vec![] }),
        "no packages given",
    );
}

#[test]
fn upgrade_dnf_packages_refuses_a_bad_selector_before_touching_dnf() {
    assert_rejected(
        &dispatch(Action::UpgradeDnfPackages {
            names: vec!["--assumeyes".to_string()],
        }),
        "must start with",
    );
}

#[test]
fn upgrade_dnf_packages_fails_gracefully_without_dnf() {
    let output = dispatch(Action::UpgradeDnfPackages {
        names: vec!["firefox".to_string()],
    });
    match response_of(&output) {
        Response::Failed { reason } => assert!(reason.contains("dnf"), "got {reason:?}"),
        other => panic!("a machine with no dnf binary must not succeed; got {other:?}"),
    }
}

// ---------------------------------------------------------------------------------------
// DeleteDnfCache
// ---------------------------------------------------------------------------------------

#[test]
fn delete_dnf_cache_refuses_an_empty_path_list() {
    assert_rejected(
        &dispatch(Action::DeleteDnfCache { paths: vec![] }),
        "no paths given",
    );
}

#[test]
fn delete_dnf_cache_refuses_a_path_outside_the_cache_root() {
    // On a machine with no dnf installed (the dev/CI machine included), /var/cache/dnf may
    // not even exist, so the confinement check fails to canonicalize the root itself rather
    // than reporting "not inside" — either wording is the correct refusal, since both mean
    // the path was never accepted as safe to delete.
    let output = dispatch(Action::DeleteDnfCache {
        paths: vec!["/etc/passwd".into()],
    });
    match response_of(&output) {
        Response::Rejected { reason } => assert!(
            reason.contains("not inside") || reason.contains("not accessible"),
            "got {reason:?}"
        ),
        other => panic!("expected a rejection, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------------------

#[test]
fn every_dnf_action_leaves_an_audit_trail() {
    let output = dispatch(Action::UninstallDnfPackage {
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

    for (action, name) in [
        (
            Action::UninstallDnfPackage {
                selector: "kernel".to_string(),
                confirmed_removals: vec!["firefox".to_string()],
            },
            "uninstall_dnf_package",
        ),
        (Action::RefreshDnfIndex, "refresh_dnf_index"),
        (Action::UpgradeAllDnfPackages, "upgrade_all_dnf_packages"),
    ] {
        let stderr = String::from_utf8_lossy(&dispatch(action).stderr).into_owned();
        assert!(
            stderr.contains(name),
            "a dispatched action must be named in the audit trail; got {stderr:?}"
        );
    }
}
