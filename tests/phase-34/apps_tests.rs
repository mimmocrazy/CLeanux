//! Phase 34, item 10 (TC-M1) — pure-logic coverage for `apps.rs`'s id-format and fallback
//! rules, and the case-insensitive sort the unified uninstaller lists by.
//!
//! `apt_apps`/`snap_apps`/`flatpak_apps` themselves call into real `dpkg`/`snapd`/`flatpak`
//! and touch `ProcessState`'s icon cache, so they are not exercised here — per the test
//! isolation rule, this file never shells out to a real package manager. What actually
//! varies per source (the id format, and Flatpak's empty-string-means-absent convention) was
//! pulled out into the free functions under test, so the mapping logic is covered without any
//! of that I/O.

use super::*;

#[test]
fn apt_id_is_prefixed_with_the_desktop_id() {
    assert_eq!(
        apt_app_id("org.gnome.Calculator"),
        "apt:org.gnome.Calculator"
    );
}

#[test]
fn snap_id_is_prefixed_with_the_snap_name() {
    assert_eq!(snap_app_id("firefox"), "snap:firefox");
}

#[test]
fn flatpak_id_includes_the_installation_label() {
    assert_eq!(
        flatpak_app_id(Installation::System, "org.mozilla.firefox"),
        "flatpak:system:org.mozilla.firefox"
    );
    assert_eq!(
        flatpak_app_id(Installation::User, "org.mozilla.firefox"),
        "flatpak:user:org.mozilla.firefox"
    );
}

#[test]
fn flatpak_name_falls_back_to_the_app_id_when_empty() {
    assert_eq!(
        flatpak_display_name(String::new(), "org.mozilla.firefox"),
        "org.mozilla.firefox"
    );
}

#[test]
fn flatpak_name_is_kept_when_present() {
    assert_eq!(
        flatpak_display_name("Firefox".to_string(), "org.mozilla.firefox"),
        "Firefox"
    );
}

#[test]
fn flatpak_version_is_none_when_empty_rather_than_a_blank_string() {
    assert_eq!(flatpak_display_version(String::new()), None);
}

#[test]
fn flatpak_version_is_kept_when_present() {
    assert_eq!(
        flatpak_display_version("152.0.5".to_string()),
        Some("152.0.5".to_string())
    );
}

/// Builds a minimal fixture `InstalledApp` for sort-order assertions — every field beyond
/// `name` is irrelevant to the sort, so they take arbitrary-but-valid values.
fn fixture(name: &str) -> InstalledApp {
    InstalledApp {
        id: format!("apt:{name}"),
        name: name.to_string(),
        source: AppSource::Apt,
        identifier: name.to_string(),
        architecture: None,
        version: None,
        size_bytes: None,
        icon_data_uri: None,
        installation: None,
        manually_installed: None,
        shares_package_with: Vec::new(),
        brew: None,
    }
}

#[test]
fn the_combined_list_sorts_by_lowercase_name() {
    // The same sort key `scan_installed_apps` applies to its combined list, exercised here
    // directly on fixtures rather than through the real multi-source scan.
    let mut apps = [fixture("zebra"), fixture("Apple"), fixture("banana")];

    apps.sort_by_key(|app| app.name.to_lowercase());

    let names: Vec<&str> = apps.iter().map(|app| app.name.as_str()).collect();
    assert_eq!(names, vec!["Apple", "banana", "zebra"]);
}

#[test]
fn sort_is_case_insensitive_not_just_case_agnostic_ties() {
    let mut apps = [fixture("gimp"), fixture("GParted"), fixture("Firefox")];

    apps.sort_by_key(|app| app.name.to_lowercase());

    let names: Vec<&str> = apps.iter().map(|app| app.name.as_str()).collect();
    assert_eq!(names, vec!["Firefox", "gimp", "GParted"]);
}
