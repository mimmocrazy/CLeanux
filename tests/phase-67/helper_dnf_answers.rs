//! Phase 67 — when dnf's preview is an answer and when it is a failure.
//!
//! Captured with `--assumeno` on Fedora 43 and 44 (dnf5) and AlmaLinux 9 (dnf 4.14).

use super::{dnf_lock_is_held, dnf_preview_is_an_answer, missing_from_dnf_plan};

const PROPOSED: &str = "Package             Arch   Version Repository      Size
Upgrading:
 qa-dep             noarch 2-1     qa           0.0   B
   replacing qa-dep noarch 1-1     <unknown>    0.0   B
Skipping packages with broken dependencies:
 qa-bad             noarch 2-1     qa           0.0   B

Transaction Summary:
 Upgrading:          1 package
";

const BROKEN: &str = "Package Arch   Version Repository      Size
Skipping packages with broken dependencies:
 qa-bad noarch 2-1     qa           0.0   B

Nothing to do.
";

const PROBLEM: &str = "Updating and loading repositories:
Repositories loaded.
Problem: cannot install the best update candidate for package qa-bad-1-1.noarch
  - nothing provides nothing-like-this needed by qa-bad-2-1.noarch from qa
";

#[test]
fn a_declined_plan_and_nothing_to_do_are_answers() {
    assert!(dnf_preview_is_an_answer(false, PROPOSED, PROBLEM));
    assert!(dnf_preview_is_an_answer(
        true,
        "Nothing to do.\n",
        "Repositories loaded.\n"
    ));
}

#[test]
fn an_upgrade_that_cannot_be_installed_is_not_zero_upgrades() {
    assert!(!dnf_preview_is_an_answer(true, BROKEN, PROBLEM));
    assert!(!dnf_preview_is_an_answer(
        true,
        " Problem: conflicting requests\nNothing to do.\n",
        ""
    ));
}

#[test]
fn a_failure_that_also_wrote_on_stdout_is_a_failure() {
    let dnf4 = "Last metadata expiration check: 0:00:04 ago on Wed Dec 23 16:41:31 2026.\nNo match for argument: nosuchpkg\n";
    assert!(!dnf_preview_is_an_answer(
        false,
        dnf4,
        "Error: No packages marked for upgrade.\n"
    ));
    assert!(!dnf_preview_is_an_answer(
        false,
        "",
        "Failed to resolve the transaction:\nNo match for argument: nosuchpkg\n"
    ));
}

#[test]
fn only_a_held_lock_is_called_one() {
    assert!(dnf_lock_is_held(
        "RPM: error: can't create transaction lock on /var/lib/rpm/.rpm.lock (Resource temporarily unavailable)\nError: Could not run transaction."
    ));
    assert!(dnf_lock_is_held(
        "Transaction failed: Failed to obtain rpm transaction lock. Another transaction is in progress."
    ));
    assert!(!dnf_lock_is_held(
        "RPM: error: can't create transaction lock on /var/lib/rpm/.rpm.lock (Read-only file system)"
    ));
    assert!(!dnf_lock_is_held(
        "[1/1] libblockdev-0:3.3.1-2.fc43.x86_ ???% |   0.0   B/s |   0.0   B |  00m00s\nTransaction failed: Rpm transaction failed."
    ));
}

#[test]
fn every_name_asked_for_must_be_in_the_plan() {
    let names = ["qa-dep".to_string(), "qa-bad".to_string()];
    let planned = super::dnf_transaction_upgrades(PROPOSED);
    assert_eq!(missing_from_dnf_plan(&names, &planned), ["qa-bad"]);
    assert!(missing_from_dnf_plan(&names[..1], &planned).is_empty());
}
