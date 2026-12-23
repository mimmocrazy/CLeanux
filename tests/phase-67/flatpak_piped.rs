//! Phase 67 — what flatpak prints when nobody is watching.
//!
//! The text in the phase 4 tests was copied from a terminal, with `[-]` in the second column.
//! Read through a pipe, the way the app reads it, that column is blank, and the Cleaner never
//! listed an unused runtime. The row here was captured through a pipe, from a runtime made for
//! the test; 1.14.6 and 1.18.6 print it the same way.

use cleanux_flatpak::{parse_installed_apps, parse_unused_refs, Installation, UnusedRef};

const PIPED: &str = " 1.\t   \torg.cleanux.qa.Platform\t1\tr\n";

fn names(text: &str) -> Vec<String> {
    parse_unused_refs(text, Installation::System)
        .iter()
        .map(UnusedRef::display_ref)
        .collect()
}

#[test]
fn a_row_flatpak_prints_through_a_pipe_is_read() {
    assert_eq!(names(PIPED), ["org.cleanux.qa.Platform/1"]);
}

#[test]
fn a_numbered_sentence_is_still_not_a_runtime() {
    let prose = "1. Proceed with these changes\n2.\n3. [-]\n4. org.kde.Platform is in use\n";
    assert!(names(prose).is_empty());
}

#[test]
fn a_size_is_read_with_the_spaces_and_commas_flatpak_really_prints() {
    // Captured: a no-break space before the unit, and a decimal comma in Italian.
    for (size, bytes) in [
        ("390.7\u{a0}MB", 390_700_000),
        ("1,0\u{a0}kB", 1_000),
        ("1.2 GB", 1_200_000_000),
        ("12\u{202f}bytes", 12),
    ] {
        let apps = parse_installed_apps(
            &format!("org.cleanux.qa.App\tApp\t1.0\t{size}\n"),
            Installation::System,
        );
        assert_eq!(apps[0].size_bytes, Some(bytes), "{size:?}");
    }
}
