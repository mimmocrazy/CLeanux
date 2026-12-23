//! Phase 6 — reading `apt list --upgradable`.
//!
//! This list is what *could* move, which is not what will. It is parsed for the names,
//! versions and origins; whether any of it happens is decided by the simulation, not here.

use cleanux_updates::{parse_upgradable, UpgradeStatus};

fn fixture(name: &str) -> String {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/phase-6/fixtures/");
    std::fs::read_to_string(format!("{path}{name}"))
        .unwrap_or_else(|e| panic!("cannot read fixture {name}: {e}"))
}

#[test]
fn the_warning_preamble_and_the_listing_header_are_not_packages() {
    // apt prints "WARNING: apt does not have a stable CLI interface" to a human, and
    // "Listing..." as a header. Either one parsed as a row would put a fictional package in
    // front of the user.
    let upgrades = parse_upgradable(&fixture("apt-list-upgradable.txt"));

    assert_eq!(upgrades.len(), 2);
    assert!(!upgrades
        .iter()
        .any(|u| u.name.contains("WARNING") || u.name.contains("Listing")));
}

#[test]
fn a_row_yields_both_versions_the_user_needs_to_see() {
    let upgrades = parse_upgradable(&fixture("apt-list-upgradable.txt"));
    let first = &upgrades[0];

    assert_eq!(first.name, "python3-software-properties");
    assert_eq!(first.from_version, "0.120");
    assert_eq!(first.to_version, "0.120.1");
    assert_eq!(first.architecture, "all");
    assert_eq!(first.origin, "resolute-updates");
}

#[test]
fn a_security_pocket_is_marked_and_an_updates_pocket_is_not() {
    let upgrades = parse_upgradable(&fixture("apt-list-upgradable-mixed.txt"));

    let curl = upgrades.iter().find(|u| u.name == "curl").expect("curl");
    assert!(curl.security);
    assert_eq!(curl.origin, "resolute-security");

    let kernel = upgrades
        .iter()
        .find(|u| u.name == "linux-generic")
        .expect("linux-generic");
    assert!(!kernel.security);
}

#[test]
fn a_version_present_in_two_pockets_keeps_the_first_and_still_counts_as_security() {
    let upgrades = parse_upgradable(
        "openssl/resolute-updates,resolute-security 3.5.1-1 amd64 [upgradable from: 3.5.0-1]\n",
    );

    assert_eq!(upgrades[0].origin, "resolute-updates");
    assert!(upgrades[0].security);
}

#[test]
fn architectures_other_than_amd64_survive_intact() {
    let upgrades = parse_upgradable(&fixture("apt-list-upgradable-mixed.txt"));
    let zlib = upgrades
        .iter()
        .find(|u| u.name == "zlib1g")
        .expect("zlib1g");

    assert_eq!(zlib.architecture, "i386");
    assert_eq!(zlib.from_version, "1:1.3.1.dfsg-4");
}

#[test]
fn an_empty_listing_is_an_empty_list_not_an_error() {
    assert!(parse_upgradable(&fixture("apt-list-upgradable-empty.txt")).is_empty());
}

#[test]
fn a_row_without_the_upgradable_marker_is_skipped_rather_than_guessed_at() {
    // `apt list` without --upgradable prints installed and available rows in the same shape
    // minus the marker. Those are not upgrades and must not be shown as any.
    let upgrades = parse_upgradable(
        "curl/resolute-security 8.14.1-2ubuntu2 amd64\n\
         bash/resolute,now 5.3-3ubuntu1 amd64 [installed]\n",
    );

    assert!(upgrades.is_empty());
}

#[test]
fn every_upgrade_starts_out_ready_until_the_simulation_says_otherwise() {
    // The list alone cannot know: status is assigned by apply_simulation, and defaulting to
    // Ready here keeps the two decisions in one place instead of two.
    let upgrades = parse_upgradable(&fixture("apt-list-upgradable.txt"));

    assert!(upgrades.iter().all(|u| u.status == UpgradeStatus::Ready));
}

#[test]
fn garbled_rows_do_not_panic() {
    for text in [
        "",
        "/",
        "a/b",
        "a/b [upgradable from: ]",
        "\t\n\t\n",
        " [upgradable from: 1]",
    ] {
        let _ = parse_upgradable(text);
    }
}
