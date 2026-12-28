//! Phase 42 — per-source diagnostics in `UpdateReport`.
//!
//! Before this phase, `scan()` called `.unwrap_or_default()` on `scan_apt()`/`scan_snaps()`/
//! `scan_flatpaks()`: a real scan failure (a held apt lock, a broken `sources.list`) and a
//! genuinely up-to-date source both came out as `{available: true, list: []}`, with nothing in
//! `UpdateReport` to tell them apart. `split_result` is the function that now keeps them
//! distinguishable — see its doc comment in `lib.rs` for why it, rather than `scan()` itself, is
//! what these tests exercise: `scan_apt`/`scan_snaps`/`scan_flatpaks` shell out to the real
//! system binaries and cannot be made to fail on demand from a test.

use cleanux_updates::{split_result, RefreshSchedule, SystemContext, UpdateReport};

#[test]
fn a_failing_scan_populates_the_error_and_leaves_the_list_empty() {
    let (items, error): (Vec<u32>, Option<String>) =
        split_result(Err("apt-get exited with status 100".to_string()));

    assert!(items.is_empty(), "a failed scan must never invent entries");
    assert_eq!(error.as_deref(), Some("apt-get exited with status 100"));
}

#[test]
fn a_successful_but_empty_scan_leaves_the_error_as_none() {
    let (items, error): (Vec<u32>, Option<String>) = split_result(Ok(Vec::new()));

    assert!(items.is_empty());
    assert_eq!(
        error, None,
        "genuinely up to date and 'the scan failed' must stay distinguishable"
    );
}

#[test]
fn a_successful_nonempty_scan_keeps_its_items_and_no_error() {
    let (items, error) = split_result(Ok(vec![1, 2, 3]));

    assert_eq!(items, vec![1, 2, 3]);
    assert_eq!(error, None);
}

/// A report built the way `scan()` builds one when a source is unavailable — no scan attempted,
/// so no error either, exactly like before this phase.
fn default_report() -> UpdateReport {
    UpdateReport {
        apt: Vec::new(),
        apt_available: false,
        apt_error: None,
        snaps: Vec::new(),
        snap_available: false,
        snap_error: None,
        snap_schedule: RefreshSchedule::default(),
        flatpaks: Vec::new(),
        flatpak_available: false,
        flatpak_error: None,
        dnf: Vec::new(),
        dnf_available: false,
        dnf_error: None,
        pacman: Vec::new(),
        pacman_available: false,
        pacman_error: None,
        system: None,
        system_available: false,
        system_error: None,
        brew: Vec::new(),
        brew_available: false,
        brew_error: None,
        context: SystemContext::default(),
    }
}

#[test]
fn a_pre_phase_42_fixture_with_no_error_fields_still_deserialises() {
    // The exact shape every `tests/phase-*` fixture built before this phase used — no
    // `*_error` key at all. `#[serde(default)]` on the three new fields is what keeps this
    // compiling against old JSON without every existing fixture needing an update.
    let json = serde_json::json!({
        "apt": [],
        "apt_available": true,
        "snaps": [],
        "snap_available": true,
        "snap_schedule": { "timer": null, "last": null, "next": null },
        "flatpaks": [],
        "flatpak_available": true,
        "context": {
            "index_age_seconds": null,
            "unattended_upgrades": false,
            "reboot_required": false,
            "reboot_required_by": []
        }
    });

    let report: UpdateReport = serde_json::from_value(json).expect("old-shaped JSON must parse");

    assert_eq!(report.apt_error, None);
    assert_eq!(report.snap_error, None);
    assert_eq!(report.flatpak_error, None);
}

#[test]
fn a_report_with_error_fields_round_trips_through_json() {
    let mut report = default_report();
    report.apt_available = true;
    report.apt_error = Some("apt-get exited with status 100".to_string());

    let json = serde_json::to_value(&report).expect("serialise");
    let round_tripped: UpdateReport = serde_json::from_value(json).expect("deserialise");

    assert_eq!(
        round_tripped.apt_error.as_deref(),
        Some("apt-get exited with status 100")
    );
    assert_eq!(round_tripped.snap_error, None);
    assert_eq!(round_tripped.flatpak_error, None);
}

/// Phase 48 — pacman's probe-only shape, mirroring what Phase 46 shipped for dnf before
/// Phase 47 gave it a real scan: `pacman` stays empty and `pacman_error` carries a fixed
/// "not implemented yet" message whenever `pacman_available` is true, so an empty list is
/// never misread as "up to date".
#[test]
fn a_pacman_probe_only_report_round_trips_through_json() {
    let mut report = default_report();
    report.pacman_available = true;
    report.pacman_error = Some("Checking pacman updates is not implemented yet.".to_string());

    let json = serde_json::to_value(&report).expect("serialise");
    let round_tripped: UpdateReport = serde_json::from_value(json).expect("deserialise");

    assert!(round_tripped.pacman.is_empty());
    assert!(round_tripped.pacman_available);
    assert_eq!(
        round_tripped.pacman_error.as_deref(),
        Some("Checking pacman updates is not implemented yet.")
    );
    // Untouched fields must not bleed into pacman's.
    assert_eq!(round_tripped.dnf_error, None);
}

/// A fixture built before this phase existed — no `pacman`/`pacman_available`/`pacman_error`
/// keys at all — must still deserialise, the same guarantee Phase 42 established for
/// `*_error` and Phase 47 relied on for `dnf`.
#[test]
fn a_pre_phase_48_fixture_with_no_pacman_fields_still_deserialises() {
    let json = serde_json::json!({
        "apt": [],
        "apt_available": true,
        "snaps": [],
        "snap_available": true,
        "snap_schedule": { "timer": null, "last": null, "next": null },
        "flatpaks": [],
        "flatpak_available": true,
        "dnf": [],
        "dnf_available": false,
        "context": {
            "index_age_seconds": null,
            "unattended_upgrades": false,
            "reboot_required": false,
            "reboot_required_by": []
        }
    });

    let report: UpdateReport = serde_json::from_value(json).expect("old-shaped JSON must parse");

    assert!(report.pacman.is_empty());
    assert!(!report.pacman_available);
    assert_eq!(report.pacman_error, None);
}
