//! Phase 49 — reading `pacman -Qu`.
//!
//! Unlike apt's list/simulation split, pacman has no separate dry-run step to cross-reference
//! here: `parse_pacman_qu` is the whole read-only scan. The real dry-run/removal guard lives
//! in the privileged helper (`crates/cleanux-helper/src/actions/pacman.rs`), run again from
//! scratch immediately before acting — this parser only answers "what does pacman say is
//! behind", using whatever sync database already exists on disk.

use cleanux_updates::{parse_pacman_qu, UpgradeStatus};

const NORMAL: &str = "\
firefox 121.0-1 -> 122.0-1
glibc 2.38-6 -> 2.38-7
linux-zen 6.6.1.zen1-1 -> 6.6.2.zen1-1
";

const WITH_IGNORED: &str = "\
firefox 121.0-1 -> 122.0-1
foo 1.0-1 -> 2.0-1 [ignored]
";

const NO_UPDATES: &str = "";

#[test]
fn a_normal_listing_yields_every_package() {
    let upgrades = parse_pacman_qu(NORMAL);
    let names: Vec<&str> = upgrades.iter().map(|u| u.name.as_str()).collect();
    assert_eq!(names, vec!["firefox", "glibc", "linux-zen"]);
}

#[test]
fn a_row_yields_both_the_old_and_new_version() {
    let upgrades = parse_pacman_qu(NORMAL);
    let firefox = upgrades.iter().find(|u| u.name == "firefox").unwrap();

    assert_eq!(
        firefox.from_version, "121.0-1",
        "unlike dnf check-update, pacman -Qu reports the installed version too"
    );
    assert_eq!(firefox.to_version, "122.0-1");
    assert_eq!(firefox.architecture, "");
    assert_eq!(firefox.origin, "");
    assert_eq!(firefox.status, UpgradeStatus::Ready);
    assert!(!firefox.security);
}

#[test]
fn an_ignored_package_is_skipped_entirely() {
    // pacman itself will not touch an [ignored] package on a real upgrade, so listing it
    // as pending would show a false promise — this is correct behaviour, not a gap.
    let upgrades = parse_pacman_qu(WITH_IGNORED);
    assert_eq!(upgrades.len(), 1, "got {upgrades:?}");
    assert_eq!(upgrades[0].name, "firefox");
    assert!(!upgrades.iter().any(|u| u.name == "foo"));
}

#[test]
fn no_updates_output_yields_an_empty_list() {
    assert!(parse_pacman_qu(NO_UPDATES).is_empty());
}

#[test]
fn empty_input_yields_an_empty_list_rather_than_panicking() {
    assert!(parse_pacman_qu("").is_empty());
}

#[test]
fn a_malformed_line_is_skipped_rather_than_panicking() {
    let text = "firefox 121.0-1 -> 122.0-1\nnot-a-real-line\nglibc missing-arrow here\n";
    let upgrades = parse_pacman_qu(text);
    assert_eq!(upgrades.len(), 1, "got {upgrades:?}");
    assert_eq!(upgrades[0].name, "firefox");
}

#[test]
fn blank_lines_are_ignored() {
    let text = "firefox 121.0-1 -> 122.0-1\n\n\nglibc 2.38-6 -> 2.38-7\n";
    let upgrades = parse_pacman_qu(text);
    assert_eq!(upgrades.len(), 2, "got {upgrades:?}");
}
