//! Phase 45 — OS/distro detection.
//!
//! Every case here is fed a captured `/etc/os-release` fixture directly through
//! `detect_from_str`, the pure core. `detect()` itself (the real-file-reading wrapper) is
//! deliberately left untested here, following this codebase's existing convention that an
//! I/O wrapper function is exercised only through its pure parse counterpart
//! (`tests/phase-6/apt_simulation.rs`, `tests/phase-33/dpkg_installed_apps.rs`) — a real
//! `/etc/os-release` always exists on the machine running the suite, so faking it would mean
//! either overriding a hardcoded path (which the function deliberately does not expose, to
//! keep the cached `detect()` simple) or asserting the developer's own distro, which is not
//! this test's job.

use cleanux_distro::{detect_from_str, Distro};

fn fixture(name: &str) -> String {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/phase-45/fixtures/"
    );
    std::fs::read_to_string(format!("{path}{name}"))
        .unwrap_or_else(|e| panic!("could not read fixture {name}: {e}"))
}

#[test]
fn ubuntu_is_debian_family() {
    assert_eq!(
        detect_from_str(&fixture("os-release-ubuntu")),
        Distro::Debian
    );
}

#[test]
fn debian_is_debian_family() {
    assert_eq!(
        detect_from_str(&fixture("os-release-debian")),
        Distro::Debian
    );
}

#[test]
fn fedora_is_fedora_family() {
    assert_eq!(
        detect_from_str(&fixture("os-release-fedora")),
        Distro::Fedora
    );
}

#[test]
fn arch_is_arch_family() {
    assert_eq!(detect_from_str(&fixture("os-release-arch")), Distro::Arch);
}

#[test]
fn manjaro_resolves_to_arch_via_id_like() {
    // Manjaro sets ID=manjaro, ID_LIKE=arch — this is the case that rules out a bare
    // ID-equality check and requires falling back to ID_LIKE.
    assert_eq!(
        detect_from_str(&fixture("os-release-manjaro")),
        Distro::Arch
    );
}

#[test]
fn opensuse_is_recognised_though_unsupported() {
    // Not a supported distro (Phases 45-50 cover Debian/Ubuntu, Fedora, Arch only), but
    // recognised on purpose: the Cleaner -> Configs tab shows a "coming soon" message on
    // openSUSE rather than treating it as fully unknown.
    assert_eq!(
        detect_from_str(&fixture("os-release-opensuse")),
        Distro::OpenSuse
    );
}

#[test]
fn an_unrecognised_distro_keeps_its_raw_id() {
    match detect_from_str(&fixture("os-release-unknown")) {
        Distro::Unknown(id) => assert_eq!(id, "nixos"),
        other => panic!("expected Unknown, got {other:?}"),
    }
}

#[test]
fn empty_content_is_unknown_with_no_id() {
    match detect_from_str("") {
        Distro::Unknown(id) => assert_eq!(id, ""),
        other => panic!("expected Unknown, got {other:?}"),
    }
}

#[test]
fn a_bare_unquoted_id_is_understood() {
    // Arch's own /etc/os-release writes ID=arch with no quotes — the format does not
    // require them, and the fixture above already covers this, but this test pins the
    // unquoting behaviour directly against a minimal, hand-built string rather than relying
    // on a fixture file's shape.
    assert_eq!(detect_from_str("ID=arch\n"), Distro::Arch);
}

#[test]
fn a_quoted_id_is_understood() {
    assert_eq!(detect_from_str("ID=\"fedora\"\n"), Distro::Fedora);
}
