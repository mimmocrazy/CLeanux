//! Phase 76 — what `rpm-ostree status --json` says, read on the machines that have one.

use cleanux_updates::system_image::{any_enabled, downloads_by_itself, parse_status, SystemImage};

fn status(deployments: &str, rest: &str) -> String {
    format!(r#"{{"deployments":[{deployments}],"transaction":null,"cached-update":null{rest}}}"#)
}

fn deployment(version: &str, checksum: &str, booted: bool) -> String {
    format!(
        r#"{{"booted":{booted},"staged":false,"version":"{version}","checksum":"{checksum}",
            "container-image-reference":"ostree-image-signed:docker://ghcr.io/ublue-os/bluefin:stable"}}"#
    )
}

#[test]
fn a_current_system_has_nothing_ready_and_nothing_offered() {
    let json = status(
        &format!(
            "{},{}",
            deployment("45.2", "b", true),
            deployment("45.1", "a", false)
        ),
        "",
    );
    assert_eq!(
        parse_status(&json).unwrap(),
        SystemImage {
            name: "bluefin:stable".into(),
            running: "45.2".into(),
            ..SystemImage::default()
        },
        "the older deployment after the running one is the way back, not an update"
    );
}

#[test]
fn the_first_deployment_is_what_the_next_restart_starts() {
    let json = status(
        &format!(
            "{},{}",
            deployment("45.3", "c", false),
            deployment("45.2", "b", true)
        ),
        "",
    );
    let image = parse_status(&json).unwrap();
    assert_eq!(image.running, "45.2");
    assert_eq!(image.ready.as_deref(), Some("45.3"));
}

#[test]
fn an_update_seen_and_not_downloaded_is_offered_until_it_is_downloaded() {
    let running = deployment("45.2", "b", true);
    let seen = r#"{"version":"45.3","checksum":"c"}"#;
    let json = status(&running, "").replace(
        r#""cached-update":null"#,
        &format!(r#""cached-update":{seen}"#),
    );
    assert_eq!(
        parse_status(&json).unwrap().offered.as_deref(),
        Some("45.3")
    );

    let both = status(&format!("{},{running}", deployment("45.3", "c", false)), "").replace(
        r#""cached-update":null"#,
        &format!(r#""cached-update":{seen}"#),
    );
    let image = parse_status(&both).unwrap();
    assert_eq!(
        (image.ready.as_deref(), image.offered),
        (Some("45.3"), None)
    );
}

#[test]
fn a_silverblue_branch_is_named_without_its_remote() {
    let json = status(
        r#"{"booted":true,"version":"45.1.4","origin":"fedora:fedora/45/x86_64/silverblue"}"#,
        "",
    );
    assert_eq!(
        parse_status(&json).unwrap().name,
        "fedora/45/x86_64/silverblue"
    );
}

#[test]
fn a_silverblue_just_installed_reads_whole() {
    let json = include_str!("system-fixtures/silverblue-45.json");
    assert_eq!(
        parse_status(json).unwrap(),
        SystemImage {
            name: "fedora/45/x86_64/silverblue".into(),
            running: "45.1.4".into(),
            ..SystemImage::default()
        }
    );
}

#[test]
fn a_pinned_image_is_named_without_its_digest() {
    let json = status(
        r#"{"booted":true,"container-image-reference":"ostree-unverified-registry:ghcr.io/ublue-os/bluefin-dx@sha256:ab"}"#,
        "",
    );
    let image = parse_status(&json).unwrap();
    assert_eq!(
        (image.name.as_str(), image.running.as_str()),
        ("bluefin-dx", "")
    );
}

#[test]
fn work_already_going_on_is_said() {
    let json = status(&deployment("45.2", "b", true), "").replace(
        r#""transaction":null"#,
        r#""transaction":["upgrade",":1.9","/x"]"#,
    );
    assert!(parse_status(&json).unwrap().busy);
}

#[test]
fn an_answer_that_is_not_a_status_is_an_error_not_a_current_system() {
    for json in [
        "",
        "{}",
        r#"{"deployments":[]}"#,
        r#"{"deployments":[{"booted":false}]}"#,
    ] {
        assert!(parse_status(json).is_err(), "{json:?}");
    }
}

#[test]
fn automatic_means_a_timer_that_is_on_and_downloads() {
    assert!(any_enabled("enabled\nnot-found\n"));
    assert!(!any_enabled("disabled\nnot-found\n"));
    assert!(!any_enabled(""));
    assert!(downloads_by_itself(
        "[Daemon]\nAutomaticUpdatePolicy=stage\n"
    ));
    assert!(!downloads_by_itself(
        "[Daemon]\n#AutomaticUpdatePolicy=stage\n"
    ));
    assert!(!downloads_by_itself(
        "[Daemon]\nAutomaticUpdatePolicy=check\n"
    ));
}
