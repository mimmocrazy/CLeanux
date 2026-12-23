//! Phase 67 — an answer from the helper that a person can read, and no answer at all.
//!
//! The three texts were captured from the real programs, upgrading with no network. The one of
//! dnf is shortened here: on Fedora 44 it had 88 lines, and an error stays on screen until it
//! is closed.

use super::{read_answer, readable};

const DNF: &str = r#"dnf failed: Updating and loading repositories:
Repositories loaded.
Total size of inbound packages is 8 MiB. Need to download 8 MiB.
After this operation, 429 KiB extra will be used (install 23 MiB, remove 23 MiB).
[ 1/19] libdnf5-plugin-expired-pgp-keys   0% |   0.0   B/s |  -1.0   B |  ?
>>> Interrupted
[ 2/19] dnf5-0:5.2.18.0-7.fc43.x86_64     0% |   0.0   B/s |  -1.0   B |  ?
>>> Interrupted
>>> Interrupted
--------------------------------------------------------------------------------
[19/19] Total                           ???% |  -6.2 KiB/s | -19.0   B |  00m00s
Failed to download packages
 Librepo error: Curl error (6): Could not resolve hostname for https://mirrors.fedoraproject.org/metalink?repo=updates-released-f43&arch=x86_64 [Could not resolve host: mirrors.fedoraproject.org]"#;

const PACMAN: &str = r#"pacman failed: error: failed retrieving file 'systemd-libs-262.3-1-x86_64.pkg.tar.zst' from fastly.mirror.pkgbuild.com : Could not resolve host: fastly.mirror.pkgbuild.com
warning: fatal error from fastly.mirror.pkgbuild.com, skipping for the remainder of this transaction
error: failed retrieving file 'krb5-1.22.5-1-x86_64.pkg.tar.zst' from fastly.mirror.pkgbuild.com : Could not resolve host: fastly.mirror.pkgbuild.com
error: failed retrieving file 'systemd-libs-262.3-1-x86_64.pkg.tar.zst' from geo.mirror.pkgbuild.com : Could not resolve host: geo.mirror.pkgbuild.com
warning: fatal error from geo.mirror.pkgbuild.com, skipping for the remainder of this transaction
error: failed retrieving file 'krb5-1.22.5-1-x86_64.pkg.tar.zst' from geo.mirror.pkgbuild.com : Could not resolve host: geo.mirror.pkgbuild.com
error: failed retrieving file 'systemd-262.3-1-x86_64.pkg.tar.zst' from fastly.mirror.pkgbuild.com : Could not resolve host: fastly.mirror.pkgbuild.com
error: failed retrieving file 'linux-api-headers-7.4-1-x86_64.pkg.tar.zst' from fastly.mirror.pkgbuild.com : Could not resolve host: fastly.mirror.pkgbuild.com
error: failed retrieving file 'pam-1.7.4-1-x86_64.pkg.tar.zst' from fastly.mirror.pkgbuild.com : Could not resolve host: fastly.mirror.pkgbuild.com
warning: failed to retrieve some files
error: failed to commit transaction (failed to retrieve some files)"#;

const APT: &str = r#"apt-get failed: E: Failed to fetch http://security.ubuntu.com/ubuntu/pool/main/d/dpkg/dpkg_1.22.6ubuntu6.7_amd64.deb  Temporary failure resolving 'archive.ubuntu.com'
E: Failed to fetch http://security.ubuntu.com/ubuntu/pool/main/s/shadow/login_4.13%2bdfsg1-4ubuntu3.4_amd64.deb  Temporary failure resolving 'archive.ubuntu.com'
E: Failed to fetch http://security.ubuntu.com/ubuntu/pool/main/p/perl/perl-base_5.38.2-3.2ubuntu0.9_amd64.deb  Temporary failure resolving 'archive.ubuntu.com'
E: Failed to fetch http://security.ubuntu.com/ubuntu/pool/main/s/shadow/passwd_4.13%2bdfsg1-4ubuntu3.4_amd64.deb  Temporary failure resolving 'archive.ubuntu.com'
E: Unable to fetch some archives, maybe run apt-get update or try with --fix-missing?"#;

#[test]
fn a_failure_without_a_network_says_so_in_a_few_lines() {
    for (text, program) in [(DNF, "dnf"), (PACMAN, "pacman"), (APT, "apt-get")] {
        let shown = readable(text);
        assert!(shown.starts_with("The package servers could not be reached."));
        assert!(shown.contains(&format!("{program} failed:")), "{shown}");
        assert!(shown.lines().count() <= 6, "{shown}");
        assert!(shown.lines().all(|line| line.chars().count() <= 241));
        assert!(!shown.contains(">>>") && !shown.contains("% |"), "{shown}");
    }
    assert!(readable(DNF).contains("Failed to download packages"));
    assert!(readable(PACMAN).contains("failed to commit transaction"));
}

#[test]
fn a_short_failure_is_not_touched() {
    for text in [
        "dnf failed: Problem: package jq requires oniguruma",
        "another package operation is in progress, so nothing was removed: E: Could not get lock",
        "one\ntwo\nthree",
    ] {
        assert_eq!(readable(text), text);
    }
}

#[test]
fn a_helper_that_dies_is_not_a_cancelled_prompt() {
    let answer = |code| read_answer("", code, None, "changed").unwrap_err();
    for code in [126, 127] {
        assert!(answer(Some(code)).contains("nothing was changed"));
    }
    for code in [None, Some(101)] {
        let reason = answer(code);
        assert!(!reason.contains("cancelled"), "{reason}");
        assert!(reason.contains("may have been done"), "{reason}");
    }
}

#[test]
fn a_script_that_failed_is_named() {
    // Fedora 44 and Ubuntu 24.04, upgrading a package whose script ends with an error.
    let dnf = "dnf failed: Updating and loading repositories:
Repositories loaded.
[1/3] Verify package files              100% |   0.0   B/s |   1.0   B |  00m00s
[2/3] Prepare transaction               100% |  50.0   B/s |   2.0   B |  00m00s
[3/3] Upgrading qa-dep-0:2-1.noarch     100% |   0.0   B/s | 124.0   B |  00m00s
>>> Running %pre scriptlet: qa-dep-0:2-1.noarch
>>> [RPM] %prein(qa-dep-2-1.noarch) scriptlet failed, exit status 3
Transaction failed: Rpm transaction failed.";
    let shown = readable(dnf);
    assert!(shown.contains("scriptlet failed, exit status 3"), "{shown}");
    assert!(!shown.contains("Running %pre"), "{shown}");

    let apt =
        "apt-get failed: debconf: delaying package configuration, since apt-utils is not installed
E: Sub-process /usr/bin/dpkg returned an error code (1)
dpkg: error processing package qa-lock (--configure):
 installed qa-lock package post-installation script subprocess returned error exit status 3";
    assert_eq!(readable(apt), apt);
}

#[test]
fn an_upgrade_that_cannot_be_installed_says_why() {
    let shown = readable(
        "dnf could not work out what to do: Updating and loading repositories:
Repositories loaded.
Problem: cannot install the best update candidate for package qa-bad-1-1.noarch
  - nothing provides nothing-like-this needed by qa-bad-2-1.noarch from qa",
    );
    assert!(shown.starts_with("dnf could not work out what to do: "));
    assert!(shown.contains("nothing provides"), "{shown}");
    assert!(!shown.contains("loaded"), "{shown}");
}
