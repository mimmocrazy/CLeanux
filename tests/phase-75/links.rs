//! Phase 75B — the addresses Settings can open: a closed list, and a clean start for the browser.
//! Nothing here opens anything.

use std::ffi::{OsStr, OsString};

use cleanux_command::outside_bundle;
use cleanux_lib::links::Link;

#[test]
fn only_the_two_addresses_can_be_asked_for() {
    let ask = |text: &str| serde_json::from_str::<Link>(text);
    assert_eq!(
        ask("\"website\"").unwrap().url(),
        "https://cleanux.pages.dev"
    );
    assert_eq!(
        ask("\"repository\"").unwrap().url(),
        "https://github.com/mimmocrazy/CLeanux"
    );
    for other in [
        "\"https://example.com\"",
        "\"file:///etc/passwd\"",
        "\"--help\"",
        "\"\"",
        "null",
    ] {
        assert!(ask(other).is_err(), "{other} was accepted");
    }
}

fn cleaned(value: &str) -> Vec<(OsString, Option<OsString>)> {
    outside_bundle(
        [("NAME".into(), value.into())],
        OsStr::new("/tmp/.mount_CLeanux"),
    )
}

#[test]
fn a_browser_started_from_the_appimage_does_not_get_its_libraries() {
    assert_eq!(
        cleaned("/tmp/.mount_CLeanux/usr/lib:/tmp/.mount_CLeanux/lib"),
        [("NAME".into(), None)]
    );
    assert_eq!(
        cleaned("/tmp/.mount_CLeanux/usr/bin:/usr/local/bin:/usr/bin"),
        [("NAME".into(), Some("/usr/local/bin:/usr/bin".into()))]
    );
    // What AppRun leaves when the variable was empty before it: an entry with nothing in it.
    assert_eq!(
        cleaned("/tmp/.mount_CLeanux/usr/lib:"),
        [("NAME".into(), None)]
    );
}

#[test]
fn what_is_not_the_bundles_is_left_alone() {
    for value in [
        "/usr/bin:/bin",
        "it_IT.UTF-8",
        "/tmp/.mount_CLeanuxOther/usr/lib",
        "unix:path=/run/user/1000/bus",
        "",
    ] {
        assert!(cleaned(value).is_empty(), "{value} was changed");
    }
    assert!(outside_bundle([("PATH".into(), "/usr/bin".into())], OsStr::new("")).is_empty());
}
