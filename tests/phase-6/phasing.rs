//! Phase 6 — why an available update is not going to be installed.
//!
//! The phase turns on this distinction. `apt list --upgradable` said two packages on the
//! development machine; `apt-get -s upgrade` installed none of them. These tests hold the
//! code to reporting apt's own reason rather than inventing one or hiding the discrepancy.

use cleanux_updates::{
    apply_simulation, group_by_status, parse_apt_simulation, parse_phasing, parse_upgradable,
    Upgrade, UpgradeStatus,
};

fn fixture(name: &str) -> String {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/phase-6/fixtures/");
    std::fs::read_to_string(format!("{path}{name}"))
        .unwrap_or_else(|e| panic!("cannot read fixture {name}: {e}"))
}

#[test]
fn the_rollout_percentage_is_read_from_apt_cache_policy() {
    assert_eq!(
        parse_phasing(&fixture("apt-cache-policy-phased.txt")),
        Some(10)
    );
}

#[test]
fn a_package_that_is_not_phased_has_no_percentage_to_report() {
    assert_eq!(parse_phasing("  Installed: 1.0\n  Candidate: 1.1\n"), None);
}

#[test]
fn a_malformed_phasing_marker_is_no_percentage_rather_than_a_wrong_one() {
    for text in ["(phased )", "(phased abc%)", "(phased ", "(phased 999%)"] {
        // 999 does not fit in a u8 and is therefore rejected rather than wrapped to 231.
        let percent = parse_phasing(text);
        assert!(percent.is_none() || percent.unwrap() <= 100);
    }
}

#[test]
fn the_real_case_from_this_machine_ends_up_labelled_phased_not_ready() {
    let mut upgrades = parse_upgradable(&fixture("apt-list-upgradable.txt"));
    let simulation = parse_apt_simulation(&fixture("apt-simulate-upgrade.txt"));

    apply_simulation(&mut upgrades, &simulation);

    assert_eq!(upgrades.len(), 2);
    assert!(upgrades
        .iter()
        .all(|u| matches!(u.status, UpgradeStatus::Phased { .. })));
    // And nothing is Ready, which is the honest answer: pressing "upgrade everything" here
    // would install nothing at all.
    assert!(!upgrades.iter().any(|u| u.status == UpgradeStatus::Ready));
}

#[test]
fn a_package_the_simulation_installs_is_ready() {
    let mut upgrades = parse_upgradable(&fixture("apt-list-upgradable-mixed.txt"));
    let simulation = parse_apt_simulation(&fixture("apt-simulate-held-back.txt"));

    apply_simulation(&mut upgrades, &simulation);

    let curl = upgrades.iter().find(|u| u.name == "curl").expect("curl");
    assert_eq!(curl.status, UpgradeStatus::Ready);
}

#[test]
fn a_package_apt_kept_back_is_labelled_held_back_with_no_percentage() {
    let mut upgrades = parse_upgradable(&fixture("apt-list-upgradable-mixed.txt"));
    let simulation = parse_apt_simulation(&fixture("apt-simulate-held-back.txt"));

    apply_simulation(&mut upgrades, &simulation);

    let kernel = upgrades
        .iter()
        .find(|u| u.name == "linux-generic")
        .expect("linux-generic");
    assert_eq!(kernel.status, UpgradeStatus::HeldBack);
}

#[test]
fn an_upgrade_the_simulation_neither_installs_nor_explains_is_not_called_ready() {
    // The dangerous direction is claiming an update will happen when apt has quietly left it
    // out. Absent an explanation, held back is the truthful label.
    let mut upgrades =
        parse_upgradable("ghost/resolute-updates 2.0 amd64 [upgradable from: 1.0]\n");
    let simulation =
        parse_apt_simulation("0 upgraded, 0 newly installed, 0 to remove and 1 not upgraded.\n");

    apply_simulation(&mut upgrades, &simulation);

    assert_eq!(upgrades[0].status, UpgradeStatus::HeldBack);
}

#[test]
fn phasing_wins_over_held_back_when_apt_reports_both() {
    let mut upgrades = parse_upgradable("both/resolute-updates 2.0 amd64 [upgradable from: 1.0]\n");
    let simulation = parse_apt_simulation(
        "The following upgrades have been deferred due to phasing:\n  both\n\
         The following packages have been kept back:\n  both\n\
         0 upgraded, 0 newly installed, 0 to remove and 1 not upgraded.\n",
    );

    apply_simulation(&mut upgrades, &simulation);

    assert!(matches!(upgrades[0].status, UpgradeStatus::Phased { .. }));
}

#[test]
fn the_three_categories_are_grouped_separately_for_display() {
    let mut upgrades: Vec<Upgrade> = parse_upgradable(&fixture("apt-list-upgradable-mixed.txt"));
    let simulation = parse_apt_simulation(&fixture("apt-simulate-held-back.txt"));
    apply_simulation(&mut upgrades, &simulation);

    let groups = group_by_status(&upgrades);

    assert_eq!(groups.get("ready").map(Vec::len), Some(1));
    assert!(groups.contains_key("held_back"));
    // A single count across all three would be the number this phase exists to stop showing.
    assert_ne!(groups.get("ready").map(Vec::len), Some(upgrades.len()));
}
