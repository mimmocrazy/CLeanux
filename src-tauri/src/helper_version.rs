//! Checking that the installed helper and this app speak the same protocol, before a password
//! is asked for.
//!
//! The app and the helper are two files, and on a real machine they can come from different
//! releases: an AppImage replaced by hand over an older helper, or an app left open while the
//! package manager updated both. The helper refuses such a request, correctly and before
//! touching anything, but it does so after the password dialog and in the protocol's own words
//! ("unsupported protocol version: 2, expected 1"), which tell nobody what to do next.
//!
//! The helper answers [`Action::Ping`] without privileges and `Ping` exists in every version,
//! so the question can be asked first by running the helper as the current user.

use cleanux_command::system_command;
use std::io::{Read, Write};
use std::process::Stdio;
use std::time::{Duration, Instant};

use cleanux_protocol::{Action, Request, Response};

/// How long the unprivileged check may take before it is given up.
const PING_TIMEOUT: Duration = Duration::from_secs(2);

const HELPER_OLDER: &str = "The installed CLeanux helper is older than the app, so this was not \
     done. Run the CLeanux installer again to update it.";

const APP_OLDER: &str = "This copy of CLeanux is older than its installed helper, so this was not \
     done. Close CLeanux and open it again; if the message comes back, run the CLeanux installer \
     again.";

/// Refuses a helper from another release, in words that say what to do.
///
/// Only a clear answer refuses. A helper that cannot be run unprivileged, says nothing or takes
/// too long is left to the real request, which reports its own failure: this check exists to
/// give a better message, and must never be the reason a working helper is not used.
pub fn check(helper_path: &str) -> Result<(), String> {
    match ping(helper_path) {
        Some(Response::Rejected { reason }) => match explain(&reason) {
            Some(message) => Err(message.to_string()),
            None => Ok(()),
        },
        _ => Ok(()),
    }
}

/// Turns a refusal caused by two different releases into a sentence for the user.
///
/// `None` for every other reason, which is then shown as the helper wrote it.
pub fn explain(reason: &str) -> Option<&'static str> {
    // The app only sends actions it knows, so an action the helper has never heard of means the
    // helper is the older of the two.
    if reason.starts_with("invalid JSON: unknown variant") {
        return Some(HELPER_OLDER);
    }

    let (sent, expected) = reason
        .strip_prefix("unsupported protocol version: ")?
        .split_once(", expected ")?;
    let sent: u32 = sent.parse().ok()?;
    let expected: u32 = expected.parse().ok()?;
    Some(if sent > expected {
        HELPER_OLDER
    } else {
        APP_OLDER
    })
}

/// Runs the helper as the current user with a `Ping` and returns its answer, if it gave one.
fn ping(helper_path: &str) -> Option<Response> {
    let request = Request::new(Action::Ping {
        echo: "version".to_string(),
    });
    let payload = serde_json::to_string(&request).ok()?;

    let mut child = system_command(helper_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    // Both messages are far smaller than a pipe's buffer, so neither side can block the other.
    // A failed write needs no handling: the answer, or its absence, says what happened.
    if let Some(mut stdin) = child.stdin.take() {
        drop(stdin.write_all(payload.as_bytes()));
    }

    let deadline = Instant::now() + PING_TIMEOUT;
    while child.try_wait().ok()?.is_none() {
        if Instant::now() >= deadline {
            drop(child.kill());
            drop(child.wait());
            return None;
        }
        std::thread::sleep(Duration::from_millis(5));
    }

    let mut answer = String::new();
    child.stdout.take()?.read_to_string(&mut answer).ok()?;
    serde_json::from_str(answer.trim()).ok()
}
