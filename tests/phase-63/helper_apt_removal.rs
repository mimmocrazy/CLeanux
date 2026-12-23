//! Phase 63 — the apt uninstall plan. The simulations are real `apt-get -s` output from
//! Ubuntu 26.04; nothing here runs apt.

use super::{check_removal_plan, is_protected, removal_arguments};

const YELP: &str = include_str!("fixtures/apt_remove_yelp.txt");
const CONTROL_CENTER: &str = include_str!("fixtures/apt_remove_control_center.txt");

const STATUS: &str = "\
Package: yelp
Status: install ok installed
Priority: optional
Architecture: amd64

Package: ubuntu-docs
Status: install ok installed
Priority: important
Architecture: all

Package: bash
Essential: yes
Status: install ok installed
Priority: required
Architecture: amd64

Package: libx
Status: install ok installed
Priority: important
Architecture: amd64

Package: libx
Status: install ok installed
Priority: optional
Architecture: i386
";

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_string()).collect()
}

#[test]
fn the_confirmed_plan_goes_ahead() {
    let confirmed = names(&["yelp", "gnome-user-docs", "ubuntu-docs"]);
    assert_eq!(check_removal_plan(YELP, "", &confirmed), Ok(()));
}

/// The bug this phase exists for: Settings takes the desktop and the login screen with it, and
/// dpkg calls all of them optional.
#[test]
fn dependents_nobody_was_shown_stop_the_uninstall() {
    let reason = check_removal_plan(CONTROL_CENTER, "", &names(&["gnome-control-center"]))
        .expect_err("only the package itself was confirmed");
    for package in ["gdm3", "ubuntu-session", "gnome-shell"] {
        assert!(reason.contains(package), "{package} is not named: {reason}");
    }
    assert!(reason.contains("Nothing was removed"));
}

#[test]
fn a_protected_dependent_stops_it_even_when_confirmed() {
    let confirmed = names(&["yelp", "gnome-user-docs", "ubuntu-docs"]);
    let reason = check_removal_plan(YELP, STATUS, &confirmed).unwrap_err();
    assert!(reason.contains("ubuntu-docs"), "{reason}");
}

#[test]
fn a_plan_that_installs_something_or_removes_nothing_is_refused() {
    let swap = "Remv yelp [49]\nInst other (1 Ubuntu [amd64])\n";
    assert!(check_removal_plan(swap, "", &names(&["yelp"])).is_err());
    assert!(check_removal_plan("0 upgraded\n", "", &names(&["yelp"])).is_err());
}

#[test]
fn protection_follows_the_architecture_when_apt_gives_one() {
    assert!(is_protected(STATUS, "bash"));
    assert!(!is_protected(STATUS, "yelp"));
    assert!(is_protected(STATUS, "libx:amd64"));
    assert!(!is_protected(STATUS, "libx:i386"));
    assert!(
        is_protected(STATUS, "libx"),
        "no architecture: any stanza counts"
    );
}

#[test]
fn the_package_name_is_the_only_thing_after_the_barrier() {
    assert_eq!(
        removal_arguments("yelp"),
        names(&[
            "remove",
            "-y",
            "--no-auto-remove",
            "--no-purge",
            "--",
            "yelp"
        ])
    );
}

/// Real output with `APT::Get::Purge "true"` in apt's configuration and without `--no-purge`.
#[test]
fn a_plan_that_deletes_configuration_is_refused() {
    let reason = check_removal_plan(
        "Purg logrotate [3.21.0-2build1]\n",
        "",
        &names(&["logrotate"]),
    )
    .unwrap_err();
    assert!(reason.contains("configuration files"), "{reason}");
}
