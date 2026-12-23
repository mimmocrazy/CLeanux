//! Phase 1 — turning a `.desktop` icon name into an actual image file.
//!
//! Runs entirely against a fixture icon tree under
//! `tests/phase-1/fixtures/icon-theme/`. Nothing here reads the machine's real
//! `/usr/share/icons`, whose contents differ per distribution and would make these tests
//! pass or fail depending on which desktop happens to be installed.

use std::path::{Path, PathBuf};

use cleanux_procs::icons::{to_data_uri, IconSearchPath};
use cleanux_procs::resolve_icon;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/phase-1/fixtures/icon-theme")
}

fn search(theme: Option<&str>) -> IconSearchPath {
    IconSearchPath {
        theme: theme.map(std::string::ToString::to_string),
        theme_roots: vec![fixtures().join("usr-share-icons")],
        flat_dirs: vec![fixtures().join("usr-share-pixmaps")],
    }
}

#[test]
fn the_users_theme_wins_over_hicolor() {
    // Both themes carry this icon. The user's chosen theme must be preferred, or the app
    // looks out of place against the rest of the desktop.
    let found = resolve_icon("themed-app", &search(Some("TestTheme"))).expect("icon not found");

    assert!(
        found.to_string_lossy().contains("TestTheme"),
        "hicolor won over the user's theme: {}",
        found.display()
    );
}

#[test]
fn hicolor_is_the_fallback_every_theme_must_have() {
    let found = resolve_icon("hicolor-only", &search(Some("TestTheme"))).expect("icon not found");

    assert!(found.to_string_lossy().contains("hicolor"));
}

#[test]
fn the_largest_useful_size_is_preferred() {
    // The fixture has this icon at 48 and 32 in the theme. Bigger is better up to the cap,
    // because the list draws on high-density displays too.
    let found = resolve_icon("themed-app", &search(Some("TestTheme"))).expect("icon not found");

    assert!(
        found.to_string_lossy().contains("48x48"),
        "picked a smaller icon than available: {}",
        found.display()
    );
}

#[test]
fn high_density_directories_are_searched() {
    // `48x48@2x` holds a denser variant and is easy to miss when globbing naively.
    let found = resolve_icon("hidpi-app", &search(Some("TestTheme"))).expect("icon not found");

    assert!(found.to_string_lossy().contains("48x48@2x"));
}

#[test]
fn loose_icons_in_pixmaps_are_found() {
    // The pre-theme convention, still used by older packages.
    let found = resolve_icon("legacy-app", &search(Some("TestTheme"))).expect("icon not found");

    assert!(found.to_string_lossy().contains("pixmaps"));
}

#[test]
fn scalable_svg_icons_are_found() {
    let found = resolve_icon("vector-app", &search(Some("TestTheme"))).expect("icon not found");

    assert_eq!(found.extension().and_then(|e| e.to_str()), Some("svg"));
}

#[test]
fn an_absolute_path_is_used_as_is() {
    // Snaps write absolute paths into Icon=, sidestepping themes entirely.
    let absolute = fixtures().join("snap-app/meta/gui/snap-icon.png");

    let found = resolve_icon(&absolute.to_string_lossy(), &search(Some("TestTheme")))
        .expect("absolute icon path not accepted");

    assert_eq!(found, absolute);
}

#[test]
fn an_absolute_path_that_does_not_exist_resolves_to_nothing() {
    // Snap icons point into /snap/<name>/current/, which breaks when the snap is removed.
    // Better no icon than a path the UI cannot load.
    let found = resolve_icon(
        "/snap/gone/current/meta/gui/icon.png",
        &search(Some("TestTheme")),
    );

    assert!(found.is_none());
}

#[test]
fn a_missing_icon_resolves_to_nothing_rather_than_a_guess() {
    assert!(resolve_icon("no-such-icon-anywhere", &search(Some("TestTheme"))).is_none());
    assert!(resolve_icon("", &search(Some("TestTheme"))).is_none());
}

#[test]
fn resolution_works_without_a_configured_theme() {
    // A minimal desktop may not report one; hicolor still has to be searched.
    let found = resolve_icon("hicolor-only", &search(None)).expect("icon not found");

    assert!(found.to_string_lossy().contains("hicolor"));
}

#[test]
fn an_icon_becomes_a_data_uri_the_webview_can_render() {
    let path = fixtures().join("usr-share-icons/hicolor/48x48/apps/hicolor-only.png");

    let uri = to_data_uri(&path).expect("could not encode the icon");

    assert!(
        uri.starts_with("data:image/png;base64,"),
        "wrong prefix: {uri}"
    );
    // Round-trip the payload to prove the encoder is not producing plausible-looking junk.
    let payload = uri.split_once("base64,").unwrap().1;
    assert_eq!(decode_base64(payload), std::fs::read(&path).unwrap());
}

#[test]
fn svg_icons_are_labelled_with_the_right_media_type() {
    let path = fixtures().join("usr-share-icons/hicolor/scalable/apps/vector-app.svg");

    let uri = to_data_uri(&path).expect("could not encode the icon");

    assert!(uri.starts_with("data:image/svg+xml;base64,"));
}

/// Independent decoder, so the encoder is checked against something other than itself.
fn decode_base64(text: &str) -> Vec<u8> {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    let values: Vec<u8> = text
        .bytes()
        .filter(|b| *b != b'=')
        .map(|b| {
            // `position` returns an index into a 64-element array, always 0..=63 — a safe
            // narrowing, not a truncation.
            #[allow(clippy::cast_possible_truncation)]
            let value = ALPHABET.iter().position(|a| *a == b).unwrap() as u8;
            value
        })
        .collect();

    let mut out = Vec::new();
    for chunk in values.chunks(4) {
        let mut buffer = 0u32;
        for (i, value) in chunk.iter().enumerate() {
            buffer |= u32::from(*value) << (18 - 6 * i);
        }
        // The buffer packs up to 3 encoded bytes into its low 24 bits; each `as u8` reads off
        // one 8-bit slice, which is the intended extraction, not a loss of information.
        #[allow(clippy::cast_possible_truncation)]
        let bytes = [(buffer >> 16) as u8, (buffer >> 8) as u8, buffer as u8];
        out.extend_from_slice(&bytes[..chunk.len() - 1]);
    }
    out
}
