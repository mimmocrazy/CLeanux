//! Phase 63 — the dnf uninstall plan, and what the upgrade guard now sees.
//!
//! The fixtures are real output captured in containers: dnf 4.14 on AlmaLinux 9, dnf5 5.4 on
//! Fedora 44. Nothing here runs dnf.

use super::{
    check_dnf_removal_plan, dnf_removal_arguments, dnf_removal_plan, dnf_transaction_removals,
    dnf_transaction_upgrades,
};

const DNF4_DEPENDENTS: &str = include_str!("fixtures/dnf4_remove_dependents.txt");
const DNF5_DEPENDENTS: &str = include_str!("fixtures/dnf5_remove_dependents.txt");
const DNF4_SINGLE: &str = include_str!("fixtures/dnf4_remove_single.txt");
const DNF5_SINGLE: &str = include_str!("fixtures/dnf5_remove_single.txt");
const DNF4_PROTECTED: &str = include_str!("fixtures/dnf4_remove_protected.txt");
const DNF5_UPGRADE: &str = include_str!("fixtures/dnf5_upgrade_replacing.txt");

const LONG: &str = "cleanux-fixture-package-with-an-extraordinarily-long-name-for-wrapping";

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_string()).collect()
}

#[test]
fn dependents_are_part_of_the_plan_in_both_generations() {
    let long = format!("{LONG}.noarch");
    let expected = names(&["fixture-base.noarch", &long, "fixture-mid.noarch"]);
    assert_eq!(dnf_removal_plan(DNF4_DEPENDENTS).unwrap(), expected);
    assert_eq!(dnf_removal_plan(DNF5_DEPENDENTS).unwrap(), expected);
}

#[test]
fn a_package_nothing_needs_is_a_plan_of_one() {
    for text in [DNF4_SINGLE, DNF5_SINGLE] {
        assert_eq!(dnf_removal_plan(text).unwrap(), names(&["mailcap.noarch"]));
    }
}

/// "Removing dependent packages:" was not a header the parser knew, so an upgrade that removed
/// dependents got past the guard that refuses upgrades which remove software.
#[test]
fn the_upgrade_guard_sees_dependent_removals() {
    for text in [DNF4_DEPENDENTS, DNF5_DEPENDENTS] {
        assert!(dnf_transaction_removals(text).contains(&"fixture-mid".to_string()));
    }
}

#[test]
fn the_version_being_replaced_is_not_reported_as_an_upgraded_package() {
    let upgraded = dnf_transaction_upgrades(DNF5_UPGRADE);
    assert!(upgraded.contains(&"curl".to_string()));
    assert!(!upgraded.contains(&"replacing".to_string()), "{upgraded:?}");
    // dnf's own summary: 41 upgraded, 1 installed.
    assert_eq!(upgraded.len(), 42);
}

#[test]
fn anything_not_fully_understood_is_an_error_and_not_a_shorter_list() {
    let cases = [
        ("no transaction", String::new()),
        ("protected", DNF4_PROTECTED.to_string()),
        (
            "unknown section",
            DNF5_DEPENDENTS.replace("Removing dependent packages:", "Reinstalling:"),
        ),
        (
            "missing total",
            DNF5_DEPENDENTS.replace("Transaction Summary:", ""),
        ),
        (
            "wrong total",
            DNF5_DEPENDENTS.replace("3 packages", "4 packages"),
        ),
        (
            "wrapped row",
            DNF4_SINGLE.replace(" mailcap ", " mailcap\n "),
        ),
    ];
    for (what, text) in cases {
        assert!(dnf_removal_plan(&text).is_err(), "{what} was accepted");
    }
}

#[test]
fn the_plan_must_be_the_confirmed_one_and_hold_nothing_protected() {
    let plan = names(&["python3-pip.noarch", "python3.x86_64"]);
    assert_eq!(check_dnf_removal_plan(&plan, &plan), Ok(()));
    assert!(check_dnf_removal_plan(&plan, &names(&["python3.x86_64"])).is_err());

    let with_sudo = names(&["foo.x86_64", "sudo.x86_64"]);
    let reason = check_dnf_removal_plan(&with_sudo, &with_sudo).unwrap_err();
    assert!(reason.contains("sudo"), "{reason}");
}

#[test]
fn the_preview_and_the_real_run_differ_only_in_the_answer() {
    let preview = dnf_removal_arguments("--assumeno", "yelp");
    let real = dnf_removal_arguments("-y", "yelp");
    assert_eq!((preview[1], real[1]), ("--assumeno", "-y"));
    assert_eq!((preview[0], &preview[2..]), (real[0], &real[2..]));
    assert_eq!(real[3..], ["--", "yelp"]);
}
