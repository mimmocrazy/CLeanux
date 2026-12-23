//! Phase 6 — the guards around upgrading packages.
//!
//! These launch the helper directly and **unprivileged**, and every one of them is a refusal
//! decided *before* `apt-get` is reached. That is deliberate twice over: it keeps the tests
//! independent of the machine running them, and it means no test in this file downloads,
//! installs or simulates anything against the real package system.
//!
//! The successful path — and the removal guard firing against a real transaction — needs
//! root, a polkit prompt and a live index, so it belongs to the manual smoke test, as the
//! successful kill, delete, purge, snap removal and unit change do in the phases before this.
//! The removal guard's own decision logic is unit-tested against captured apt output in
//! `helper_apt.rs`.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use cleanux_protocol::{
    Action, Request, Response, EXIT_REJECTED, MAX_REFRESH_SNAPS, MAX_UPGRADE_PACKAGES,
};

fn run_helper(input: &str) -> Output {
    let mut process = Command::new(env!("CARGO_BIN_EXE_cleanux-helper"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("could not start the helper");

    // As in Phase 5: a broken pipe on an oversized request is the bound working, not a
    // broken test.
    let _ = process
        .stdin
        .as_mut()
        .expect("stdin unavailable")
        .write_all(input.as_bytes());

    process
        .wait_with_output()
        .expect("waiting on helper failed")
}

fn send(action: Action) -> Output {
    let request = Request::new(action);
    run_helper(&serde_json::to_string(&request).expect("must serialise"))
}

fn upgrade(names: &[&str]) -> Output {
    send(Action::UpgradePackages {
        names: names.iter().map(|n| n.to_string()).collect(),
    })
}

fn refresh(names: &[&str]) -> Output {
    send(Action::RefreshSnaps {
        names: names.iter().map(|n| n.to_string()).collect(),
    })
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
fn an_empty_selection_is_refused_rather_than_treated_as_upgrade_everything() {
    // The two are separate actions on purpose. An empty list quietly becoming "all packages"
    // would be the worst possible interpretation of an ambiguous request.
    assert_rejected(&upgrade(&[]), "no packages given to upgrade");
    assert_rejected(&refresh(&[]), "no snaps given to refresh");
}

#[test]
fn more_packages_than_the_cap_are_refused() {
    let many: Vec<String> = (0..=MAX_UPGRADE_PACKAGES)
        .map(|i| format!("package{i}"))
        .collect();
    let names: Vec<&str> = many.iter().map(String::as_str).collect();

    assert_rejected(&upgrade(&names), "too many");
}

#[test]
fn more_snaps_than_the_cap_are_refused() {
    let many: Vec<String> = (0..=MAX_REFRESH_SNAPS)
        .map(|i| format!("snap{i}"))
        .collect();
    let names: Vec<&str> = many.iter().map(String::as_str).collect();

    assert_rejected(&refresh(&names), "too many");
}

#[test]
fn a_name_that_could_be_read_as_a_flag_is_refused() {
    // Reaching apt-get with these would be handing it options through the package list.
    for name in ["--reinstall", "-y", "--allow-remove-essential", "-o"] {
        let output = upgrade(&[name]);
        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "{name:?} must be refused"
        );
    }
}

#[test]
fn a_path_instead_of_a_package_name_is_refused() {
    for name in ["/etc/passwd", "../../etc/shadow", "./local.deb"] {
        let output = upgrade(&[name]);
        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "{name:?} must be refused"
        );
    }
}

#[test]
fn shell_metacharacters_and_separators_are_refused() {
    // There is no shell to escape into — the argv is an array — and these are still refused,
    // because a name that needs quoting is not a package name.
    for name in [
        "curl; reboot",
        "$(reboot)",
        "`reboot`",
        "curl vim",
        "curl\nvim",
        "curl|tee",
        "curl&",
    ] {
        let output = upgrade(&[name]);
        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "{name:?} must be refused"
        );
    }
}

#[test]
fn an_embedded_nul_is_refused() {
    let output = upgrade(&["cu\0rl"]);
    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
}

#[test]
fn an_empty_package_name_inside_a_valid_list_is_refused() {
    // The whole request goes, not just the bad entry: a partially honoured request is a
    // request the user did not make.
    assert_rejected(&upgrade(&["curl", ""]), "empty");
}

#[test]
fn an_over_long_name_is_refused() {
    let long = "a".repeat(500);
    let output = upgrade(&[&long]);
    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
}

#[test]
fn an_invalid_snap_name_is_refused() {
    for name in ["--dangerous", "../hello", "hello world", "Hello", ""] {
        let output = refresh(&[name]);
        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "{name:?} must be refused"
        );
    }
}

#[test]
fn an_oversized_request_is_refused_without_being_parsed() {
    let request = Request::new(Action::UpgradePackages {
        names: vec!["a".repeat(200_000)],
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
    let output = upgrade(&["curl; reboot"]);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert!(
        stderr.contains("REFUSED") || stderr.contains("REJECTED"),
        "the outcome must appear in the audit trail: {stderr:?}"
    );
}

#[test]
fn the_audit_trail_says_what_was_refused_and_why() {
    // A request that fails validation is refused *before* it becomes an action, so the trail
    // names the offending input and the reason rather than an action that never ran. That is
    // the ordering the audit rule wants: nothing is named as having been attempted when
    // nothing was.
    let output = upgrade(&["curl; reboot"]);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert!(
        stderr.contains("curl; reboot"),
        "the refused input must appear in the audit trail: {stderr:?}"
    );
    assert!(
        stderr.contains("package name"),
        "the reason must appear in the audit trail: {stderr:?}"
    );
}

#[test]
fn a_valid_package_name_gets_past_validation() {
    // The counterweight: the guards must not be so broad that nothing is ever upgradable.
    // This is checked on the request rather than by running the helper, because running it
    // would reach apt on the machine executing the test suite — which the project's test
    // isolation rule forbids.
    let action = Action::UpgradePackages {
        names: vec![
            "curl".to_string(),
            "python3-software-properties".to_string(),
            "linux-image-7.0.0-28-generic".to_string(),
            "libstdc++6".to_string(),
            "g++:i386".to_string(),
        ],
    };

    assert!(action.validate().is_ok(), "{action:?} must pass validation");
}

#[test]
fn the_fieldless_actions_validate_without_arguments_to_get_wrong() {
    for action in [
        Action::RefreshAptIndex,
        Action::UpgradeAllPackages,
        Action::UpdateSystemFlatpak,
    ] {
        assert!(action.validate().is_ok(), "{action:?} must pass validation");
    }
}
