//! Phase 33 — reading which Flatpak applications are installed, with enough detail (name,
//! version, size) for the unified uninstaller's list — as opposed to Phase 25B's
//! `parse_installed_app_ids`, which only needs the bare ID to answer "is this still here."
//!
//! Nothing here runs flatpak. Every input is captured text.

use cleanux_flatpak::{parse_installed_apps, FlatpakAppInfo, Installation};

/// What `flatpak list --app --columns=application,name,version,size` prints on a real
/// machine — tab-separated, one app per line, no header.
const REAL_LISTING: &str = "\
org.mozilla.firefox\tFirefox\t152.0.5\t265.1 MB
org.videolan.VLC\tVLC\t3.0.21\t89.4 MB
com.spotify.Client\tSpotify\t\t184.0 MB
";

fn find<'a>(apps: &'a [FlatpakAppInfo], app_id: &str) -> &'a FlatpakAppInfo {
    apps.iter()
        .find(|app| app.app_id == app_id)
        .unwrap_or_else(|| panic!("{app_id} is missing from the parsed list"))
}

#[test]
fn extracts_every_app_from_a_real_listing() {
    let apps = parse_installed_apps(REAL_LISTING, Installation::System);
    assert_eq!(apps.len(), 3);
}

#[test]
fn name_version_and_size_come_through() {
    let apps = parse_installed_apps(REAL_LISTING, Installation::System);
    let firefox = find(&apps, "org.mozilla.firefox");

    assert_eq!(firefox.name, "Firefox");
    assert_eq!(firefox.version, "152.0.5");
    assert_eq!(firefox.size_bytes, Some(265_100_000));
}

#[test]
fn a_missing_version_is_empty_not_an_excuse_to_drop_the_row() {
    // Not every app declares a version; that must not make the whole row vanish.
    let apps = parse_installed_apps(REAL_LISTING, Installation::System);
    let spotify = find(&apps, "com.spotify.Client");

    assert_eq!(spotify.version, "");
    assert_eq!(spotify.size_bytes, Some(184_000_000));
}

#[test]
fn every_row_is_attributed_to_the_installation_the_caller_named() {
    let system = parse_installed_apps(REAL_LISTING, Installation::System);
    let user = parse_installed_apps(REAL_LISTING, Installation::User);

    assert!(system
        .iter()
        .all(|app| app.installation == Installation::System));
    assert!(user
        .iter()
        .all(|app| app.installation == Installation::User));
}

#[test]
fn a_header_row_is_not_read_as_an_app() {
    let listing =
        "Application\tName\tVersion\tSize\norg.mozilla.firefox\tFirefox\t152.0.5\t265.1 MB\n";
    let apps = parse_installed_apps(listing, Installation::System);

    assert_eq!(apps.len(), 1);
    assert_eq!(apps[0].app_id, "org.mozilla.firefox");
}

#[test]
fn an_empty_installation_is_an_empty_list_not_an_error() {
    let apps = parse_installed_apps("", Installation::System);
    assert!(apps.is_empty());
}

#[test]
fn a_line_missing_columns_is_dropped_rather_than_guessed_at() {
    let listing = "org.mozilla.firefox\tFirefox\n";
    let apps = parse_installed_apps(listing, Installation::System);
    assert!(apps.is_empty());
}

#[test]
fn an_unparseable_size_leaves_the_row_with_no_size_rather_than_dropping_it() {
    let listing = "org.mozilla.firefox\tFirefox\t152.0.5\tnot a size\n";
    let apps = parse_installed_apps(listing, Installation::System);

    assert_eq!(
        apps.len(),
        1,
        "the row itself is still real, just missing a size"
    );
    assert_eq!(apps[0].size_bytes, None);
}

#[test]
fn garbled_input_does_not_panic() {
    let inputs = [
        "\u{0}\u{0}\u{0}",
        "....",
        "\t\t\t",
        "org.mozilla.firefox",
        "org.mozilla.firefox\t\t\t\t\t\t\t",
    ];

    for input in inputs {
        let _ = parse_installed_apps(input, Installation::System);
    }
}
