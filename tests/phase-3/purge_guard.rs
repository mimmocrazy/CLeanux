//! Phase 3 — the guards around purging packages.
//!
//! Purging is the destructive thing this phase adds, and the helper does it as root by
//! invoking `dpkg`. These tests launch the helper directly and **unprivileged**, so every
//! one of them exercises a refusal: nothing here can purge anything for real.
//!
//! Deliberately absent: a test that actually purges a package. That needs root, an
//! interactive polkit prompt and a real package database — none of which a test suite should
//! touch. The successful path is covered by the manual smoke test instead, exactly as
//! Phase 1 leaves the successful kill and Phase 2 the successful delete to a human.
//!
//! The test that matters most here is [`refuses_a_package_that_is_installed`]: purging
//! software the user still runs is the worst thing this feature could do.

use std::io::Write;
use std::process::{Command, Output, Stdio};

use cleanux_protocol::{Action, Request, Response, EXIT_REJECTED, MAX_PURGE_PACKAGES};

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

fn purge(selectors: &[&str]) -> Output {
    let action = Action::PurgePackages {
        selectors: selectors.iter().map(|s| s.to_string()).collect(),
    };
    run_helper(&serde_json::to_string(&Request::new(action)).unwrap())
}

fn response_from(output: &Output) -> Response {
    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str(stdout.trim())
        .unwrap_or_else(|e| panic!("helper produced an invalid response: {e}\nstdout: {stdout}"))
}

fn rejection_reason(output: &Output) -> String {
    match response_from(output) {
        Response::Rejected { reason } => reason,
        other => panic!("expected a rejection, got {other:?}"),
    }
}

#[test]
fn refuses_an_empty_package_list() {
    // Nothing selected is not the same as "purge everything": it must be an explicit
    // refusal, never a silent no-op reported as success.
    let output = purge(&[]);

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
    assert!(
        rejection_reason(&output).contains("no packages"),
        "unhelpful refusal"
    );
}

#[test]
fn refuses_a_package_that_is_installed() {
    // The guard this phase is built around. `dpkg` itself is installed on any machine that
    // can run these tests, so asking to purge it is a request to remove the package manager
    // from under the system. The helper re-reads dpkg's status database and refuses because
    // the package is not in `deinstall ok config-files` state — not because of anything the
    // app claimed.
    let output = purge(&["dpkg:amd64"]);

    assert_eq!(
        output.status.code(),
        Some(EXIT_REJECTED),
        "the helper did not refuse to purge an installed package"
    );

    let reason = rejection_reason(&output);
    assert!(
        reason.contains("config-files"),
        "the refusal does not explain that only residual packages may be purged: {reason}"
    );
}

#[test]
fn refuses_a_package_that_is_not_in_the_database_at_all() {
    let output = purge(&["cleanux-no-such-package:amd64"]);

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
    assert!(rejection_reason(&output).contains("config-files"));
}

#[test]
fn refuses_a_selector_that_would_be_read_as_a_flag() {
    // `-r` is dpkg's remove flag. The name charset forbids a leading `-`, so a selector can
    // never reach dpkg's argv as an option — the injection is impossible by construction,
    // not prevented by escaping.
    for selector in ["-r", "--purge", "--force-all", "-rf"] {
        let output = purge(&[selector]);
        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "{selector} was not refused"
        );
    }
}

#[test]
fn refuses_a_path_traversal_attempt() {
    for selector in [
        "../etc/passwd",
        "/etc/passwd",
        "./relative",
        "foo/../../bar",
    ] {
        let output = purge(&[selector]);
        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "{selector} was not refused"
        );
    }
}

#[test]
fn refuses_a_selector_containing_whitespace() {
    // A space is how a single argument would become two. dpkg receives an argv array rather
    // than a command string, so this could not split anything even if it got through — but
    // the narrow charset means it does not get through.
    for selector in ["foo bar", "foo\tbar", "foo\nbar", " leading", "trailing "] {
        let output = purge(&[selector]);
        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "{selector:?} was not refused"
        );
    }
}

#[test]
fn refuses_shell_metacharacters() {
    // There is no shell anywhere in this path, so none of these could ever be interpreted.
    // They are refused anyway: the helper runs as root, and a name that cannot occur in
    // dpkg's database has no business reaching dpkg's argv.
    for selector in [
        "foo;rm -rf /",
        "foo&&bar",
        "foo|bar",
        "$(whoami)",
        "`id`",
        "foo>out",
    ] {
        let output = purge(&[selector]);
        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "{selector:?} was not refused"
        );
    }
}

#[test]
fn refuses_an_embedded_null_byte() {
    // A NUL would truncate the string at the C boundary, so what the audit trail recorded
    // and what dpkg received could differ. Rejected before either happens.
    let output = purge(&["foo\0bar"]);

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
}

#[test]
fn refuses_an_empty_or_too_short_name() {
    for selector in ["", "a", ":amd64", "a:amd64"] {
        let output = purge(&[selector]);
        assert_eq!(
            output.status.code(),
            Some(EXIT_REJECTED),
            "{selector:?} was not refused"
        );
    }
}

#[test]
fn refuses_an_over_long_name() {
    let long = "a".repeat(300);
    let output = purge(&[long.as_str()]);

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
    assert!(rejection_reason(&output).contains("too long"));
}

#[test]
fn refuses_uppercase_which_dpkg_names_never_contain() {
    let output = purge(&["NotAPackage:amd64"]);

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
}

#[test]
fn refuses_an_empty_architecture_qualifier() {
    let output = purge(&["some-package:"]);

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
}

#[test]
fn refuses_more_packages_than_the_cap_allows() {
    // A bound keeps one request from walking the whole database, and keeps the list to a
    // size a user could plausibly have reviewed in the confirmation dialog.
    let selectors: Vec<String> = (0..MAX_PURGE_PACKAGES + 1)
        .map(|i| format!("pkg{i}:amd64"))
        .collect();
    let borrowed: Vec<&str> = selectors.iter().map(|s| s.as_str()).collect();

    let output = purge(&borrowed);

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
    assert!(rejection_reason(&output).contains("too many"));
}

#[test]
fn one_bad_selector_rejects_the_whole_request() {
    // Purging "the valid ones and never mind the rest" would act on a list the user never
    // saw. A request is all-or-nothing.
    let output = purge(&["dpkg:amd64", "../etc/passwd"]);

    assert_eq!(output.status.code(), Some(EXIT_REJECTED));
}

#[test]
fn the_audit_trail_names_the_action() {
    let output = purge(&["dpkg:amd64"]);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert!(
        stderr.contains("purge_packages"),
        "the privileged action was not recorded: {stderr}"
    );
}

#[test]
fn a_refused_package_is_named_in_the_audit_trail() {
    // "Something was refused" is not an audit trail. Which package, and why, is.
    let output = purge(&["cleanux-no-such-package:amd64"]);
    let stderr = String::from_utf8_lossy(&output.stderr);

    assert!(
        stderr.contains("cleanux-no-such-package"),
        "the refused package was not named: {stderr}"
    );
}
