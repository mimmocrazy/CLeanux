//! Phase 47 — reading `dnf check-update`.
//!
//! Unlike apt's list/simulation split, dnf has no separate dry-run step to cross-reference
//! here: `parse_dnf_check_update` is the whole read-only scan. The real dry-run/removal guard
//! lives in the privileged helper (`crates/cleanux-helper/src/actions/dnf.rs`), run again from
//! scratch immediately before acting — this parser only answers "what does dnf say is behind".
//!
//! Every fixture is loaded via `include_str!`, per this phase's convention.

use cleanux_updates::{parse_dnf_check_update, UpgradeStatus};

const NORMAL: &str = include_str!("fixtures/dnf_check_update_normal.txt");
const NO_UPDATES: &str = include_str!("fixtures/dnf_check_update_no_updates.txt");
const WITH_OBSOLETES: &str = include_str!("fixtures/dnf_check_update_with_obsoletes.txt");

#[test]
fn a_normal_listing_yields_every_package() {
    let upgrades = parse_dnf_check_update(NORMAL);
    let names: Vec<&str> = upgrades.iter().map(|u| u.name.as_str()).collect();
    assert_eq!(
        names,
        vec!["firefox", "kernel", "kernel-core", "NetworkManager"]
    );
}

#[test]
fn a_row_yields_the_arch_version_and_repo_but_no_installed_version() {
    let upgrades = parse_dnf_check_update(NORMAL);
    let firefox = upgrades.iter().find(|u| u.name == "firefox").unwrap();

    assert_eq!(firefox.architecture, "x86_64");
    assert_eq!(firefox.to_version, "120.0-1.fc40");
    assert_eq!(firefox.origin, "updates");
    assert_eq!(
        firefox.from_version, "",
        "dnf check-update never reports the currently-installed version"
    );
    assert_eq!(firefox.status, UpgradeStatus::Ready);
    assert!(
        !firefox.security,
        "no second --security invocation is made in this phase"
    );
}

#[test]
fn the_banner_line_is_never_mistaken_for_a_package() {
    let upgrades = parse_dnf_check_update(NORMAL);
    assert!(!upgrades.iter().any(|u| u.name.contains("Last metadata")));
}

#[test]
fn no_updates_output_yields_an_empty_list() {
    assert!(parse_dnf_check_update(NO_UPDATES).is_empty());
}

#[test]
fn empty_input_yields_an_empty_list_rather_than_panicking() {
    assert!(parse_dnf_check_update("").is_empty());
}

#[test]
fn obsoleting_packages_are_never_parsed_as_ordinary_upgrades() {
    // The fixture lists one genuine update (firefox) before the "Obsoleting Packages"
    // section, then an obsoleted/obsoleting pair after it (old-firefox and the indented
    // firefox detail line). Only the first firefox entry must survive.
    let upgrades = parse_dnf_check_update(WITH_OBSOLETES);

    assert_eq!(upgrades.len(), 1, "got {upgrades:?}");
    assert_eq!(upgrades[0].name, "firefox");
    assert!(!upgrades.iter().any(|u| u.name == "old-firefox"));
}
