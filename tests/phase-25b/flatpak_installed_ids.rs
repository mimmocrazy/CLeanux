//! Phase 25B — reading which flatpak applications are currently installed, the negative
//! signal `scan_flatpak_leftovers` is matched against.
//!
//! Nothing here runs flatpak. Every input is captured text.

use cleanux_flatpak::parse_installed_app_ids;

/// What `flatpak list --app --columns=application` prints on a real machine — one app ID per
/// line, no header, no other columns.
const REAL_LISTING: &str = "\
org.mozilla.firefox
org.videolan.VLC
com.spotify.Client
";

#[test]
fn extracts_every_app_id_from_a_real_listing() {
    let ids = parse_installed_app_ids(REAL_LISTING);

    assert_eq!(
        ids,
        vec![
            "org.mozilla.firefox",
            "org.videolan.VLC",
            "com.spotify.Client"
        ]
    );
}

#[test]
fn a_header_row_is_not_read_as_an_app_id() {
    // Not flatpak's own default output, but defensive against any future `--columns` shape
    // that does add one back — a header must never turn into a phantom "installed" app.
    let listing = "Application ID\norg.mozilla.firefox\n";

    let ids = parse_installed_app_ids(listing);

    assert_eq!(ids, vec!["org.mozilla.firefox"]);
}

#[test]
fn an_empty_installation_is_an_empty_list_not_an_error() {
    let ids = parse_installed_app_ids("");

    assert!(ids.is_empty());
}

#[test]
fn blank_lines_are_skipped() {
    let listing = "org.mozilla.firefox\n\n\norg.videolan.VLC\n";

    let ids = parse_installed_app_ids(listing);

    assert_eq!(ids, vec!["org.mozilla.firefox", "org.videolan.VLC"]);
}

#[test]
fn a_single_component_word_is_not_read_as_an_app_id() {
    // Reverse-DNS IDs need at least two dot-separated components; a stray word of prose (a
    // warning line, say) must not be trusted as an installed application.
    let listing = "warning\norg.mozilla.firefox\n";

    let ids = parse_installed_app_ids(listing);

    assert_eq!(ids, vec!["org.mozilla.firefox"]);
}

#[test]
fn garbled_input_does_not_panic() {
    let inputs = [
        "\u{0}\u{0}\u{0}",
        "....",
        "org..firefox",
        ".org.mozilla",
        "org.mozilla.",
        "\t\t\t",
        "a.b.c.d.e.f.g.h.i.j",
    ];

    for input in inputs {
        let _ = parse_installed_app_ids(input);
    }
}
