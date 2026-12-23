//! Phase 33 — narrowing snapd's snap list down to the apps a user can meaningfully uninstall.
//!
//! `parse_installed_snaps` reuses the same JSON [`parse_snapd_snaps`] (Phase 4) already
//! parses, so this file does not repeat that phase's malformed-input/chunked-HTTP coverage —
//! it only proves the new `status == "active" && type == "app"` filter holds.

use cleanux_snap::{parse_installed_snaps, InstalledSnap};

/// A realistic slice of `GET /v2/snaps?select=all`: two revisions of one app (one active,
/// one superseded — the Phase 4 case), a base snap, the `snapd` snap itself, and a plain
/// single-revision app. Every entry needs `type`; older captured fixtures may lack it, which
/// is why the field defaults to empty rather than failing to parse (covered below).
const SNAPD_SNAPS: &str = r#"{"type":"sync","status-code":200,"result":[
    {"name":"brave","revision":"658","status":"installed","installed-size":211050496,
     "version":"1.92.143","channel":"latest/stable","type":"app"},
    {"name":"brave","revision":"661","status":"active","installed-size":211042304,
     "version":"1.92.144","channel":"latest/stable","type":"app"},
    {"name":"firefox","revision":"8595","status":"active","installed-size":265113600,
     "version":"152.0.5-1","channel":"latest/stable","type":"app"},
    {"name":"core22","revision":"2411","status":"active","installed-size":77574144,
     "version":"20260225","channel":"stable","type":"base"},
    {"name":"snapd","revision":"27406","status":"active","installed-size":52531200,
     "version":"2.76","channel":"latest/stable","type":"snapd"}
]}"#;

fn find<'a>(apps: &'a [InstalledSnap], name: &str) -> Option<&'a InstalledSnap> {
    apps.iter().find(|app| app.name == name)
}

#[test]
fn only_active_app_type_snaps_are_returned() {
    let apps = parse_installed_snaps(SNAPD_SNAPS).expect("fixture must parse");

    assert_eq!(
        apps.len(),
        2,
        "brave (active) and firefox, nothing else: {apps:?}"
    );
    assert!(find(&apps, "brave").is_some());
    assert!(find(&apps, "firefox").is_some());
}

#[test]
fn a_superseded_revision_of_an_app_is_excluded() {
    // brave:658 is "installed" (superseded), not "active" — Phase 4's own cleanup target,
    // not something offered for uninstall here.
    let apps = parse_installed_snaps(SNAPD_SNAPS).expect("fixture must parse");
    let brave = find(&apps, "brave").expect("the active brave revision must be present");
    assert_eq!(
        brave.version, "1.92.144",
        "must be the active revision's version, not 658's"
    );
}

#[test]
fn a_base_snap_is_never_offered_for_uninstall() {
    let apps = parse_installed_snaps(SNAPD_SNAPS).expect("fixture must parse");
    assert!(
        find(&apps, "core22").is_none(),
        "CRITICAL: a base snap must never be offered as an uninstallable app"
    );
}

#[test]
fn the_snapd_snap_itself_is_never_offered_for_uninstall() {
    let apps = parse_installed_snaps(SNAPD_SNAPS).expect("fixture must parse");
    assert!(
        find(&apps, "snapd").is_none(),
        "CRITICAL: snapd must never be offered as an uninstallable app"
    );
}

#[test]
fn sizes_and_versions_come_through() {
    let apps = parse_installed_snaps(SNAPD_SNAPS).expect("fixture must parse");
    let firefox = find(&apps, "firefox").expect("firefox must be present");
    assert_eq!(firefox.size_bytes, 265_113_600);
    assert_eq!(firefox.version, "152.0.5-1");
}

#[test]
fn an_entry_with_no_type_field_at_all_is_excluded_not_defaulted_to_app() {
    // Older captured replies (and this crate's own Phase 4 fixtures) may predate the `type`
    // field. Defaulting a missing type to empty-string, rather than "app", is the safe
    // direction: an entry this parser cannot classify is left out, never offered as
    // something safe to remove.
    let json = r#"{"result":[
        {"name":"mystery","revision":"1","status":"active","installed-size":1}
    ]}"#;
    let apps = parse_installed_snaps(json).expect("must parse");
    assert!(
        apps.is_empty(),
        "an unclassified snap must not be offered for uninstall"
    );
}

#[test]
fn an_empty_result_is_an_empty_list_not_an_error() {
    let apps = parse_installed_snaps(r#"{"type":"sync","result":[]}"#).expect("must parse");
    assert!(apps.is_empty());
}

#[test]
fn malformed_input_is_an_error_not_a_panic() {
    for bad in ["", "not json", "{}", r#"{"result":"not-a-list"}"#] {
        assert!(
            parse_installed_snaps(bad).is_err(),
            "{bad:?} should be reported as unreadable"
        );
    }
}
