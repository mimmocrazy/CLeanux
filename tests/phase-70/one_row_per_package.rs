//! Phase 70: a computer with 32-bit libraries names the same package once per architecture.
//! 1.1.2 passed both rows on, and the Updates screen could not be drawn.

use cleanux_updates::{one_row_per_package, parse_dnf_check_update, parse_upgradable, Upgrade};

/// What `apt list --upgradable` prints on a computer with Steam on it.
const LISTING: &str = "Listing...
libc6/resolute-updates 2.43-2ubuntu2 amd64 [upgradable from: 2.43-2ubuntu1]
libc6/resolute-updates,resolute-security 2.43-2ubuntu2 i386 [upgradable from: 2.43-2ubuntu1]
curl/resolute-updates 8.18.0-1ubuntu2 amd64 [upgradable from: 8.18.0-1ubuntu1]
libgcc-s1/resolute-updates 16-1ubuntu1 amd64 [upgradable from: 15-1ubuntu1]
libgcc-s1/resolute-updates 16-1ubuntu1 i386 [upgradable from: 15-1ubuntu1]
";

fn names(upgrades: &[Upgrade]) -> Vec<&str> {
    upgrades.iter().map(|u| u.name.as_str()).collect()
}

#[test]
fn a_package_of_two_architectures_is_one_upgrade() {
    let parsed = parse_upgradable(LISTING);
    assert_eq!(parsed.len(), 5, "the listing itself repeats two names");

    let rows = one_row_per_package(parsed);
    assert_eq!(names(&rows), ["libc6", "curl", "libgcc-s1"]);
    assert_eq!(rows[0].architecture, "amd64, i386");
    assert_eq!(rows[1].architecture, "amd64");
}

#[test]
fn a_security_update_of_either_architecture_is_a_security_update() {
    let rows = one_row_per_package(parse_upgradable(LISTING));
    assert!(rows[0].security, "only the i386 row came from security");
    assert!(!rows[1].security);
}

#[test]
fn the_same_row_twice_names_its_architecture_once() {
    let mut parsed = parse_upgradable(LISTING);
    parsed.extend(parse_upgradable(LISTING));
    let rows = one_row_per_package(parsed);
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0].architecture, "amd64, i386");
}

#[test]
fn dnf_repeats_a_name_too() {
    let rows = one_row_per_package(parse_dnf_check_update(
        "glibc.i686                2.43-4.fc44        updates\n\
         glibc.x86_64              2.43-4.fc44        updates\n\
         curl.x86_64               8.18.0-2.fc44      updates\n",
    ));
    assert_eq!(names(&rows), ["glibc", "curl"]);
    assert_eq!(rows[0].architecture, "i686, x86_64");
}

#[test]
fn nothing_is_nothing() {
    assert!(one_row_per_package(Vec::new()).is_empty());
}
