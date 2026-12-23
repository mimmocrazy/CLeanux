//! Phase 45 — dnf/pacman binary-presence probing.
//!
//! Same shape as `tests/phase-4/availability.rs`: exercised against a temporary directory so
//! the result never depends on what happens to be installed on the machine running the suite
//! (dev machine and CI both run Ubuntu, so `dnf`/`pacman` are never actually present).

use std::fs;
use std::path::PathBuf;

use cleanux_distro::binary_available;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-phase45-{tag}-{}-{:?}",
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
    let binary = dir.join("dnf");
    fs::write(&binary, b"#!/bin/sh\n").expect("could not create the fake binary");

    assert!(binary_available(&binary));

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn an_absent_binary_is_reported_as_missing_rather_than_erroring() {
    let dir = temp_dir("absent");

    assert!(!binary_available(&dir.join("dnf")));
    assert!(!binary_available(&dir.join("pacman")));

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_path_under_a_directory_that_does_not_exist_is_simply_missing() {
    // No panic, no io::Error surfacing: the question has a plain answer.
    assert!(!binary_available(&PathBuf::from(
        "/nonexistent-cleanux-test/usr/bin/dnf"
    )));
}

#[test]
fn the_real_checks_answer_without_panicking() {
    // Whatever this machine has (Ubuntu, in dev and CI — so both false in practice), both
    // must return a bool rather than failing. Asserting a particular value here would make
    // the suite depend on the developer's install, which is exactly what requirement 4 of
    // the Phase 45 plan rules out.
    let _ = cleanux_distro::dnf_available();
    let _ = cleanux_distro::pacman_available();
}
