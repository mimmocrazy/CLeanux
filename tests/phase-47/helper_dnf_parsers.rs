//! Pure-parser tests for `crates/cleanux-helper/src/actions/dnf.rs`.
//!
//! Included into that module via `#[path]` (see `dnf.rs`'s `#[cfg(test)] mod
//! helper_dnf_parsers`), so these tests run in-process against the private functions —
//! never against a real `dnf`/`rpm` binary. Every fixture is loaded with `include_str!`
//! from a sibling `fixtures/*.txt` file, per this phase's convention (the opposite of
//! Phase 46's inline-literal convention), specifically so the dnf4/dnf5 pairs stay easy to
//! diff and extend independently of the test code.

use super::{
    classify_dnf_header, dnf_removal_refusal, dnf_removal_verdict, dnf_transaction_removals,
    dnf_transaction_upgrades, dnf_upgrade_tail, is_dnf_protected, repos_failed_from_output,
    rpm_q_confirms_installed, upgrade_touches_the_kernel, DnfSection,
};

const DNF4_UPGRADE_ONLY: &str = include_str!("fixtures/dnf_transaction_upgrade_only_dnf4.txt");
const DNF5_UPGRADE_ONLY: &str = include_str!("fixtures/dnf_transaction_upgrade_only_dnf5.txt");
const DNF4_WITH_REMOVAL: &str = include_str!("fixtures/dnf_transaction_with_removal_dnf4.txt");
const DNF5_WITH_REMOVAL: &str = include_str!("fixtures/dnf_transaction_with_removal_dnf5.txt");
const NOTHING_TO_DO: &str = include_str!("fixtures/dnf_transaction_nothing_to_do.txt");
const TAB_INDENTED: &str = include_str!("fixtures/dnf_transaction_tab_indented.txt");

const RPM_Q_INSTALLED: &str = include_str!("fixtures/rpm_q_installed.txt");
const RPM_Q_NOT_INSTALLED: &str = include_str!("fixtures/rpm_q_not_installed.txt");
const RPM_Q_AMBIGUOUS: &str = include_str!("fixtures/rpm_q_ambiguous.txt");

// --- dnf_transaction_upgrades / dnf_transaction_removals -------------------------------

#[test]
fn dnf4_upgrade_only_has_no_removals() {
    assert!(dnf_transaction_removals(DNF4_UPGRADE_ONLY).is_empty());
}

#[test]
fn dnf4_upgrade_only_lists_upgrades_and_installs() {
    let upgraded = dnf_transaction_upgrades(DNF4_UPGRADE_ONLY);
    assert_eq!(upgraded, vec!["firefox", "vim-enhanced", "vim-filesystem"]);
}

#[test]
fn dnf5_upgrade_only_has_no_removals() {
    assert!(dnf_transaction_removals(DNF5_UPGRADE_ONLY).is_empty());
}

#[test]
fn dnf5_upgrade_only_lists_upgrades_and_weak_deps() {
    let upgraded = dnf_transaction_upgrades(DNF5_UPGRADE_ONLY);
    assert_eq!(upgraded, vec!["firefox", "firefox-langpacks"]);
}

#[test]
fn dnf4_with_removal_lists_removing_and_removing_unused() {
    let removals = dnf_transaction_removals(DNF4_WITH_REMOVAL);
    assert_eq!(removals, vec!["old-compat-lib", "orphan-support-lib"]);
}

#[test]
fn dnf4_with_removal_still_lists_the_upgrade() {
    let upgraded = dnf_transaction_upgrades(DNF4_WITH_REMOVAL);
    assert_eq!(upgraded, vec!["glibc"]);
}

#[test]
fn dnf5_with_removal_lists_erasing_and_erasing_dependencies() {
    // dnf5 spells the same bucket "Erasing:"/"Erasing dependencies:" instead of dnf4's
    // "Removing:"/"Removing unused dependencies:" — this is the cross-generation
    // vocabulary difference the header-bucketing parser exists to tolerate.
    let removals = dnf_transaction_removals(DNF5_WITH_REMOVAL);
    assert_eq!(removals, vec!["old-compat-lib", "orphan-support-lib"]);
}

#[test]
fn dnf5_with_removal_still_lists_the_upgrade() {
    let upgraded = dnf_transaction_upgrades(DNF5_WITH_REMOVAL);
    assert_eq!(upgraded, vec!["glibc"]);
}

#[test]
fn nothing_to_do_has_no_upgrades_or_removals() {
    assert!(dnf_transaction_upgrades(NOTHING_TO_DO).is_empty());
    assert!(dnf_transaction_removals(NOTHING_TO_DO).is_empty());
}

#[test]
fn a_tab_indented_package_row_is_recognized_same_as_a_space_indented_one() {
    // Phase 57 (deferred Phase-54 finding F): dnf's own output is normally space-indented,
    // but the indentation check accepts a leading tab too — this fixture uses a real tab
    // byte before each package row (see the fixture file's `^I` under `cat -A`) to confirm
    // that path is exercised, not merely present in the source.
    assert_eq!(dnf_transaction_upgrades(TAB_INDENTED), vec!["firefox"]);
    assert_eq!(
        dnf_transaction_removals(TAB_INDENTED),
        vec!["old-compat-lib"]
    );
}

#[test]
fn unrecognized_header_never_becomes_a_package_row() {
    // The bare "Package Arch Version Repository Size" column header and the "===" rule in
    // the dnf4 fixture are unindented lines this parser does not recognize as a section
    // header — they must reset the section, never be picked up as an item under whichever
    // section preceded them.
    let text =
        "Upgrading:\n firefox x86_64 1 updates 1 M\nPackage Arch Version\n unexpected x86_64\n";
    assert_eq!(dnf_transaction_upgrades(text), vec!["firefox"]);
}

// --- classify_dnf_header -----------------------------------------------------------------

#[test]
fn classify_dnf_header_is_case_insensitive() {
    assert_eq!(classify_dnf_header("UPGRADING:"), DnfSection::Upgrade);
    assert_eq!(
        classify_dnf_header("Erasing Dependencies:"),
        DnfSection::Remove
    );
}

#[test]
fn classify_dnf_header_rejects_unknown_headers() {
    assert_eq!(classify_dnf_header("Obsoleting Packages"), DnfSection::None);
    assert_eq!(classify_dnf_header("Transaction Summary"), DnfSection::None);
}

// --- repos_failed_from_output ------------------------------------------------------------

#[test]
fn repos_failed_from_output_extracts_repo_names() {
    let text = "Failed to synchronize cache for repo 'rpmfusion-free', ignoring this repo.\n";
    assert_eq!(repos_failed_from_output(text), vec!["rpmfusion-free"]);
}

#[test]
fn repos_failed_from_output_is_empty_on_clean_output() {
    assert!(repos_failed_from_output("Metadata cache created.\n").is_empty());
}

#[test]
fn repos_failed_from_output_deduplicates() {
    let text = "Failed to synchronize cache for repo 'updates', ignoring this repo.\n\
                Failed to synchronize cache for repo 'updates', ignoring this repo.\n";
    assert_eq!(repos_failed_from_output(text), vec!["updates"]);
}

// --- is_dnf_protected ----------------------------------------------------------------------

#[test]
fn is_dnf_protected_matches_known_names_case_insensitively() {
    assert!(is_dnf_protected("kernel"));
    assert!(is_dnf_protected("NetworkManager"));
    assert!(is_dnf_protected("networkmanager"));
    assert!(is_dnf_protected("SYSTEMD"));
}

#[test]
fn is_dnf_protected_does_not_match_ordinary_packages() {
    assert!(!is_dnf_protected("firefox"));
    assert!(!is_dnf_protected("vim-enhanced"));
}

// --- upgrade_touches_the_kernel ------------------------------------------------------------

#[test]
fn upgrade_touches_the_kernel_true_for_kernel_core() {
    let upgraded = vec!["kernel-core".to_string(), "firefox".to_string()];
    assert!(upgrade_touches_the_kernel(&upgraded));
}

#[test]
fn upgrade_touches_the_kernel_false_when_absent() {
    let upgraded = vec!["firefox".to_string(), "vim-enhanced".to_string()];
    assert!(!upgrade_touches_the_kernel(&upgraded));
}

// --- rpm_q_confirms_installed --------------------------------------------------------------

#[test]
fn rpm_q_confirms_installed_single_line() {
    assert_eq!(
        rpm_q_confirms_installed(RPM_Q_INSTALLED),
        Some("firefox".to_string())
    );
}

#[test]
fn rpm_q_confirms_installed_empty_output_is_none() {
    assert_eq!(rpm_q_confirms_installed(RPM_Q_NOT_INSTALLED), None);
}

#[test]
fn rpm_q_confirms_installed_ambiguous_multiline_is_none() {
    assert_eq!(rpm_q_confirms_installed(RPM_Q_AMBIGUOUS), None);
}

// --- dnf_upgrade_tail / dnf_removal_refusal -------------------------------------------------

#[test]
fn dnf_upgrade_tail_without_names() {
    assert_eq!(dnf_upgrade_tail(None), vec!["upgrade".to_string()]);
}

#[test]
fn dnf_upgrade_tail_with_names_uses_double_dash() {
    let names = vec!["firefox".to_string(), "vim".to_string()];
    assert_eq!(
        dnf_upgrade_tail(Some(&names)),
        vec![
            "upgrade".to_string(),
            "--".to_string(),
            "firefox".to_string(),
            "vim".to_string(),
        ]
    );
}

#[test]
fn dnf_removal_refusal_names_every_package() {
    let removals = vec![
        "old-compat-lib".to_string(),
        "orphan-support-lib".to_string(),
    ];
    let reason = dnf_removal_refusal(&removals);
    assert!(reason.contains("old-compat-lib"));
    assert!(reason.contains("orphan-support-lib"));
    assert!(reason.contains("2 package"));
}

// --- dnf_removal_verdict (STRCMP-001) -------------------------------------------------------

#[test]
fn dnf_removal_verdict_allows_matching_unprotected_name() {
    assert!(dnf_removal_verdict("firefox", "firefox").is_ok());
}

#[test]
fn dnf_removal_verdict_refuses_protected_resolved_name() {
    // The STRCMP-001 regression case: an arch-qualified selector resolves to a bare
    // protected name that never string-matches the denylist on its own.
    let err = dnf_removal_verdict("kernel.x86_64", "kernel").unwrap_err();
    assert!(err.contains("protected"));
}

#[test]
fn dnf_removal_verdict_refuses_mismatched_alias_even_when_unprotected() {
    // Fail-closed on any alias, not just protected ones: what is confirmed and what is
    // removed must be the same package.
    assert!(dnf_removal_verdict("vim-enhanced.x86_64", "vim-enhanced").is_err());
}
