//! Phase 65 — a new app next to a helper from another release.
//!
//! Every other test runs an app and a helper built from the same sources, which is why none of
//! them could see this: on a machine where only the app had been replaced, each privileged
//! action asked for the password and then failed with "unsupported protocol version: 2,
//! expected 1".
//!
//! The helpers here are small stand-in scripts in a temporary directory. They answer as a real
//! helper of that version does, and note every run, so a test can also tell that nothing was
//! started a second time through `pkexec`. The installed helper is never touched.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use cleanux_protocol::{parse_request, Action, PROTOCOL_VERSION};

use super::call_helper;
use crate::helper_version::{check, explain};

static NEXT: AtomicU32 = AtomicU32::new(0);

struct StandIn {
    dir: PathBuf,
    path: PathBuf,
}

impl StandIn {
    fn new(body: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "cleanux-helper-version-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let source = dir.join("source");
        let path = dir.join("cleanux-helper");
        let runs = dir.join("runs");
        std::fs::write(
            &source,
            format!(
                "#!/bin/sh\ncat >/dev/null\necho run >>'{}'\n{body}\n",
                runs.display()
            ),
        )
        .expect("write stand-in");
        // Installed by another process: a file this one had open for writing can be refused as
        // "text file busy" when a parallel test forks at the wrong moment.
        let installed = Command::new("install")
            .args(["-m", "755"])
            .args([&source, &path])
            .status()
            .expect("run install");
        assert!(installed.success());
        Self { dir, path }
    }

    /// A helper that refuses this app's requests because it speaks `version`.
    fn speaking(version: u32) -> Self {
        Self::new(&format!(
            "echo '{{\"status\":\"rejected\",\"reason\":\"{}\"}}'\nexit 2",
            refusal(PROTOCOL_VERSION, version)
        ))
    }

    fn path(&self) -> &str {
        self.path.to_str().expect("utf-8 path")
    }

    fn runs(&self) -> usize {
        std::fs::read_to_string(self.dir.join("runs"))
            .unwrap_or_default()
            .lines()
            .count()
    }
}

impl Drop for StandIn {
    fn drop(&mut self) {
        drop(std::fs::remove_dir_all(&self.dir));
    }
}

fn refusal(sent: u32, expected: u32) -> String {
    format!("unsupported protocol version: {sent}, expected {expected}")
}

fn ping() -> Action {
    Action::Ping {
        echo: "hello".to_string(),
    }
}

#[test]
fn an_older_helper_is_refused_before_the_password_dialog() {
    let helper = StandIn::speaking(PROTOCOL_VERSION - 1);

    let error = call_helper(helper.path(), ping(), "changed").unwrap_err();

    assert!(error.contains("helper is older than the app"), "{error}");
    assert!(error.contains("installer again"), "{error}");
    assert!(!error.contains("protocol"), "{error}");
    assert_eq!(helper.runs(), 1, "only the unprivileged check may run");
}

#[test]
fn an_older_app_is_told_to_reopen() {
    let helper = StandIn::speaking(PROTOCOL_VERSION + 1);

    let error = call_helper(helper.path(), ping(), "changed").unwrap_err();

    assert!(error.contains("open it again"), "{error}");
    assert!(!error.contains("protocol"), "{error}");
    assert_eq!(helper.runs(), 1);
}

#[test]
fn a_helper_of_the_same_version_passes() {
    let helper =
        StandIn::new(r#"echo '{"status":"ok","result":{"result":"pong","echo":"version"}}'"#);
    assert_eq!(check(helper.path()), Ok(()));
    assert_eq!(helper.runs(), 1);
}

/// The check gives a better message; it must never stop a helper that would have worked.
#[test]
fn an_unclear_answer_is_left_to_the_real_request() {
    for body in [
        "exit 1",
        "echo nonsense",
        r#"echo '{"status":"rejected","reason":"something else"}'"#,
    ] {
        assert_eq!(check(StandIn::new(body).path()), Ok(()), "{body}");
    }
    assert_eq!(
        check(Path::new("/nonexistent/helper").to_str().unwrap()),
        Ok(())
    );
}

#[test]
fn a_helper_that_never_answers_does_not_hold_the_app() {
    let helper = StandIn::new("exec sleep 30");
    let started = Instant::now();
    assert_eq!(check(helper.path()), Ok(()));
    assert!(started.elapsed() < Duration::from_secs(10));
}

/// The sentence is recognised by its wording, so the wording comes from the code the helper
/// runs: rephrasing it there fails here.
#[test]
fn the_helpers_real_refusals_are_recognised() {
    for (sent, expected_words) in [(0, "open it again"), (999, "helper is older")] {
        let raw = format!(r#"{{"protocol_version":{sent},"action":"ping","echo":"x"}}"#);
        let reason = parse_request(&raw).unwrap_err();
        assert!(
            explain(&reason).unwrap().contains(expected_words),
            "{reason}"
        );
    }

    let later =
        format!(r#"{{"protocol_version":{PROTOCOL_VERSION},"action":"from_a_later_release"}}"#);
    let unknown = parse_request(&later).unwrap_err();
    assert!(
        explain(&unknown).unwrap().contains("helper is older"),
        "{unknown}"
    );

    assert_eq!(explain("the package is held"), None);
}
