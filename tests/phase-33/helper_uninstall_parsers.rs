//! Phase 33 — the helper's own parsers for the unified application uninstaller, unit-tested
//! inside the privileged binary.
//!
//! `parse_matching_package_stanzas`, `parse_installed_snap_names` and
//! `parse_installed_flatpak_ids` are the load-bearing half of the three new uninstall
//! guards: everything else in `uninstall_apt_package`/`remove_snap`/`uninstall_system_flatpak`
//! is a decision made from what these functions return, so a wrong answer here means a wrong
//! decision no matter how careful the code around it is.
//!
//! They live inside the binary for the same reason `parse_disabled_snap_selectors` does: the
//! helper deliberately keeps its own minimal parsers rather than linking `cleanux-dpkg` /
//! `cleanux-snap` / `cleanux-flatpak`, so an integration test spawning the binary cannot
//! reach them directly. The refusal path as a whole is covered from the outside by
//! `helper_uninstall_guard.rs`.
//!
//! Phase 43 split the helper into `actions/*.rs` by domain: `parse_matching_package_stanzas`
//! and `PackageStatus` stayed with the apt/dpkg-uninstall logic in `actions::apt` (this file's
//! own `super`, since that is where the `#[path]` include below lives), while the snap and
//! flatpak parsers moved to `actions::packages` and are reached by their full crate path.

use super::{parse_matching_package_stanzas, PackageStatus};
use crate::actions::packages::{parse_installed_flatpak_ids, parse_installed_snap_names};

// ---------------------------------------------------------------------------------------
// parse_matching_package_stanzas
// ---------------------------------------------------------------------------------------

/// A synthetic slice of `/var/lib/dpkg/status`, shaped like the real file: stanzas
/// separated by a blank line, fields in no particular order within a stanza, and two
/// architectures sharing one package name (the multi-arch case the guard has to resolve).
const DPKG_STATUS: &str = "\
Package: bash
Status: install ok installed
Priority: required
Architecture: amd64
Essential: yes

Package: htop
Status: install ok installed
Priority: optional
Architecture: amd64

Package: libfoo
Status: install ok installed
Priority: optional
Architecture: amd64

Package: libfoo
Status: install ok installed
Priority: optional
Architecture: i386

Package: oldtool
Status: deinstall ok config-files
Priority: optional
Architecture: amd64
";

#[test]
fn finds_the_one_stanza_for_an_ordinary_package() {
    let matches = parse_matching_package_stanzas(DPKG_STATUS, "htop");
    assert_eq!(
        matches,
        vec![PackageStatus {
            architecture: "amd64".to_string(),
            status: "install ok installed".to_string(),
            essential: false,
            priority: "optional".to_string(),
        }]
    );
}

#[test]
fn finds_essential_and_priority_correctly() {
    let matches = parse_matching_package_stanzas(DPKG_STATUS, "bash");
    assert_eq!(matches.len(), 1);
    assert!(matches[0].essential, "bash must be reported Essential");
    assert_eq!(matches[0].priority, "required");
}

#[test]
fn returns_every_architecture_for_a_multiarch_package() {
    let mut matches = parse_matching_package_stanzas(DPKG_STATUS, "libfoo");
    matches.sort_by(|a, b| a.architecture.cmp(&b.architecture));

    assert_eq!(matches.len(), 2, "both architectures must be reported");
    assert_eq!(matches[0].architecture, "amd64");
    assert_eq!(matches[1].architecture, "i386");
}

#[test]
fn reports_a_config_files_only_package_with_its_real_status() {
    // Nothing here decides policy — that is uninstall_apt_package's job. The parser's only
    // duty is to report what dpkg actually said, including a package that is not installed
    // at all in any meaningful sense.
    let matches = parse_matching_package_stanzas(DPKG_STATUS, "oldtool");
    assert_eq!(matches.len(), 1);
    assert_eq!(matches[0].status, "deinstall ok config-files");
}

#[test]
fn a_name_with_no_stanza_returns_nothing() {
    assert!(parse_matching_package_stanzas(DPKG_STATUS, "doesnotexist").is_empty());
}

#[test]
fn a_final_stanza_with_no_trailing_blank_line_still_counts() {
    let text =
        "Package: last\nStatus: install ok installed\nPriority: optional\nArchitecture: amd64\n";
    let matches = parse_matching_package_stanzas(text, "last");
    assert_eq!(matches.len(), 1);
    assert_eq!(matches[0].status, "install ok installed");
}

#[test]
fn continuation_lines_cannot_be_mistaken_for_fields() {
    // A wrapped Description or Depends line starts with whitespace and must never be read
    // as a new Package/Status/Priority field, which would corrupt the stanza it belongs to.
    let text = "\
Package: wrapped
Status: install ok installed
 Description: this line is indented and starts with a real field name
Priority: optional
Architecture: amd64
";
    let matches = parse_matching_package_stanzas(text, "wrapped");
    assert_eq!(matches.len(), 1);
    assert_eq!(matches[0].status, "install ok installed");
}

// ---------------------------------------------------------------------------------------
// parse_installed_snap_names
// ---------------------------------------------------------------------------------------

/// Captured from a real `snap list --all --color=never --unicode=never`.
const SNAP_LIST: &str = "\
Name                       Version                         Rev    Tracking         Publisher           Notes
bare                       1.0                             5      latest/stable    canonical**         base
bitwarden                  2026.4.0                        159    latest/stable    bitwarden**         -
brave                      1.92.143                        658    latest/stable    brave**             disabled
brave                      1.92.144                        661    latest/stable    brave**             -
core22                     20260225                        2411   latest/stable    canonical**         base
snapd                      2.76                            27406  latest/stable    canonical**         snapd
";

#[test]
fn finds_every_distinct_snap_name() {
    let names = parse_installed_snap_names(SNAP_LIST);
    for expected in ["bare", "bitwarden", "brave", "core22", "snapd"] {
        assert!(names.contains(expected), "{expected} must be found");
    }
    assert_eq!(names.len(), 5, "brave's two revisions collapse to one name");
}

#[test]
fn a_name_with_no_row_is_absent() {
    let names = parse_installed_snap_names(SNAP_LIST);
    assert!(!names.contains("thissnapdoesnotexist"));
}

#[test]
fn the_header_row_is_never_mistaken_for_a_snap() {
    let names = parse_installed_snap_names(SNAP_LIST);
    assert!(!names.contains("Name"));
}

#[test]
fn empty_output_finds_nothing() {
    assert!(parse_installed_snap_names("").is_empty());
}

// ---------------------------------------------------------------------------------------
// parse_installed_flatpak_ids
// ---------------------------------------------------------------------------------------

#[test]
fn finds_every_application_id_one_per_line() {
    let text = "org.mozilla.firefox\ncom.obsproject.Studio\norg.videolan.VLC\n";
    let ids = parse_installed_flatpak_ids(text);
    assert_eq!(ids.len(), 3);
    assert!(ids.contains("org.mozilla.firefox"));
    assert!(ids.contains("com.obsproject.Studio"));
    assert!(ids.contains("org.videolan.VLC"));
}

#[test]
fn blank_lines_are_ignored() {
    let text = "org.mozilla.firefox\n\n\ncom.obsproject.Studio\n";
    let ids = parse_installed_flatpak_ids(text);
    assert_eq!(ids.len(), 2);
}

#[test]
fn empty_flatpak_output_finds_nothing() {
    assert!(parse_installed_flatpak_ids("").is_empty());
}

#[test]
fn an_id_with_no_row_is_absent() {
    let ids = parse_installed_flatpak_ids("org.mozilla.firefox\n");
    assert!(!ids.contains("org.gimp.GIMP"));
}
