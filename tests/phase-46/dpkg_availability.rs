//! Phase 46 — `dpkg` binary-presence probing for `cleanux-dpkg`.
//!
//! Before this phase `cleanux-dpkg`'s installed-app scan was the only backend the unified
//! uninstaller had, so nothing needed to ask whether dpkg was actually there. Now that
//! `cleanux-dnf` exists as a second backend, `apt_apps` gates on this — tested here the same
//! way `tests/phase-45/manager_binaries.rs` tests `cleanux_distro::binary_available`.

use std::fs;
use std::path::PathBuf;

use cleanux_dpkg::binary_available;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-phase46-{tag}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("could not create the temporary directory");
    dir
}

#[test]
fn a_present_binary_is_reported_as_available() {
    let dir = temp_dir("present");
    let binary = dir.join("dpkg");
    fs::write(&binary, b"#!/bin/sh\n").expect("could not create the fake binary");

    assert!(binary_available(&binary));

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn an_absent_binary_is_reported_as_missing_rather_than_erroring() {
    let dir = temp_dir("absent");

    assert!(!binary_available(&dir.join("dpkg")));

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_path_under_a_directory_that_does_not_exist_is_simply_missing() {
    assert!(!binary_available(&PathBuf::from(
        "/nonexistent-cleanux-test/usr/bin/dpkg"
    )));
}

#[test]
fn the_real_check_answers_without_panicking() {
    // This machine (Ubuntu, dev and CI alike) genuinely has dpkg, unlike the dnf/pacman
    // probes — but the point still holds: assert only that it returns, not which way.
    let _ = cleanux_dpkg::dpkg_available();
}
