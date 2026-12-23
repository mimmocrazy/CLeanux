//! Phase 67 — what apt-get and dpkg print when an upgrade or an uninstall does not work.
//!
//! Captured on Debian 13 and Ubuntu 24.04, with another process holding each lock, a package
//! whose script fails and a download without a network.

use super::{failure_detail, lock_is_held, missing_from_plan};

#[test]
fn a_held_lock_is_recognised() {
    for text in [
        "E: Could not get lock /var/lib/dpkg/lock-frontend. It is held by process 5997 (perl)\nE: Unable to acquire the dpkg frontend lock (/var/lib/dpkg/lock-frontend), is another process using it?",
        "E: Could not get lock /var/lib/dpkg/lock. It is held by process 6014 (perl)\nE: Unable to lock the administration directory (/var/lib/dpkg/), is another process using it?",
        "E: Could not get lock /var/cache/apt/archives/lock. It is held by process 6031 (perl)\nE: Unable to lock directory /var/cache/apt/archives/",
        "E: Could not get lock /var/lib/apt/lists/lock. It is held by process 6054 (perl)\nE: Unable to lock directory /var/lib/apt/lists/",
        "dpkg: error: dpkg frontend lock was locked by /usr/bin/perl process with pid 5997\nNote: removing the lock file is always wrong",
        "dpkg: error: dpkg database lock was locked by another process with pid 6014",
    ] {
        assert!(lock_is_held(text), "{text}");
    }
}

#[test]
fn a_package_with_lock_in_its_name_is_not_a_held_lock() {
    for text in [
        "E: Failed to fetch http://deb.debian.org/debian/pool/main/libb/libblockdev/libblockdev3_3.3.0-2.1_amd64.deb  Temporary failure resolving 'deb.debian.org'",
        "dpkg: error processing package xscreensaver-lock (--configure):",
        "E: Sub-process /usr/bin/dpkg returned an error code (1)",
    ] {
        assert!(!lock_is_held(text), "{text}");
    }
}

#[test]
fn the_reason_dpkg_gave_is_found_on_stdout() {
    let stdout = "Unpacking qa-lock (2) over (1) ...\nSetting up qa-lock (2) ...\ndpkg: error processing package qa-lock (--configure):\n installed qa-lock package post-installation script subprocess returned error exit status 3\nSetting up tree (2.2.1-1) ...\nErrors were encountered while processing:\n qa-lock\n";
    let said = "dpkg: error processing package qa-lock (--configure):\n installed qa-lock package post-installation script subprocess returned error exit status 3";
    let apt = "E: Sub-process /usr/bin/dpkg returned an error code (1)";
    assert_eq!(
        failure_detail(&format!("{apt}\n"), stdout),
        format!("{apt}\n{said}")
    );
    assert_eq!(failure_detail("", stdout), said);
    assert_eq!(failure_detail("", "Setting up tree (2.2.1-1) ...\n"), "");
}

const PLAN: &str = "bash is already the newest version (5.2.21-2ubuntu4).
Inst dpkg [1.22.6ubuntu6.6] (1.22.6ubuntu6.7 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64])
Inst libc6:i386 [2.39-0ubuntu8.12] (2.39-0ubuntu8.13 Ubuntu:24.04/noble-updates [i386]) []
Inst tzdata [2025b-0ubuntu0.24.04] (2025b-0ubuntu0.24.04.1 Ubuntu:24.04/noble-updates [all])
Conf dpkg (1.22.6ubuntu6.7 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64])
";

#[test]
fn every_name_asked_for_must_be_in_the_plan() {
    let missing = |names: &[&str]| {
        missing_from_plan(
            &names.iter().map(ToString::to_string).collect::<Vec<_>>(),
            PLAN,
        )
    };
    assert!(missing(&["dpkg", "libc6:i386"]).is_empty());
    assert!(missing(&["dpkg:amd64", "libc6", "tzdata:amd64"]).is_empty());
    assert_eq!(missing(&["dpkg", "bash"]), ["bash"]);
    assert_eq!(missing(&["libc6:amd64", "dpk"]), ["libc6:amd64", "dpk"]);
    assert!(missing(&[]).is_empty());
}
