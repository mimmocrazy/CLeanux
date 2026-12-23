//! Phase 4 — reading flatpak's output.
//!
//! The rule this phase adopts is that **flatpak decides what is unused**, never this
//! project: `flatpak list --app-runtime=REF` ignores extension refs such as
//! `org.freedesktop.Platform.GL.default`, so recomputing the set here would offer to delete
//! an extension that is still in use. These tests therefore cover reading flatpak's answer,
//! not deriving one.
//!
//! Nothing here runs flatpak. Every input is captured text.

use cleanux_flatpak::{attach_sizes, parse_ref_sizes, parse_unused_refs, Installation, UnusedRef};

/// What `flatpak uninstall --unused --system` prints before its confirmation prompt.
const TRANSACTION_TABLE: &str = "

        ID                                          Branch            Op
 1. [-] org.freedesktop.Platform.GL.default         25.08             r
 2. [-] org.freedesktop.Platform.codecs-extra       25.08-extra       r
 3. [-] org.kde.Platform                            5.15-25.08        r

Proceed with these changes to the system installation? [Y/n]:
";

/// What `flatpak list --columns=ref,size` prints. Tab-separated.
const REF_SIZES: &str = "\
org.freedesktop.Platform.GL.default/x86_64/25.08\t457.0 MB
org.kde.Platform/x86_64/5.15-25.08\t974.3 MB
org.gtk.Gtk3theme.Yaru/x86_64/3.22\t744.4 kB
org.freedesktop.Sdk/x86_64/25.08\t1.7 GB
";

#[test]
fn extracts_every_ref_from_a_transaction_table() {
    let refs = parse_unused_refs(TRANSACTION_TABLE, Installation::System);

    let names: Vec<String> = refs.iter().map(UnusedRef::display_ref).collect();
    assert_eq!(
        names,
        vec![
            "org.freedesktop.Platform.GL.default/25.08",
            "org.freedesktop.Platform.codecs-extra/25.08-extra",
            "org.kde.Platform/5.15-25.08",
        ]
    );
}

#[test]
fn attributes_refs_to_the_installation_they_came_from() {
    // The distinction drives whether a polkit prompt appears, so it must not be guessed
    // from the ref itself — the caller states it.
    let system = parse_unused_refs(TRANSACTION_TABLE, Installation::System);
    let user = parse_unused_refs(TRANSACTION_TABLE, Installation::User);

    assert!(system
        .iter()
        .all(|entry| entry.installation == Installation::System));
    assert!(user
        .iter()
        .all(|entry| entry.installation == Installation::User));
}

#[test]
fn reads_a_plain_ref_list_too() {
    let refs = parse_unused_refs(
        "org.freedesktop.Sdk/x86_64/25.08\norg.kde.Platform/x86_64/5.15-25.08\n",
        Installation::User,
    );

    assert_eq!(
        refs.iter().map(UnusedRef::display_ref).collect::<Vec<_>>(),
        vec!["org.freedesktop.Sdk/25.08", "org.kde.Platform/5.15-25.08"]
    );
}

#[test]
fn nothing_unused_yields_an_empty_list_not_an_error() {
    assert!(parse_unused_refs("", Installation::System).is_empty());
    assert!(parse_unused_refs("\n\n", Installation::System).is_empty());
    assert!(parse_unused_refs("Nothing unused to uninstall\n", Installation::System).is_empty());
}

#[test]
fn prose_never_becomes_something_offered_for_deletion() {
    // The whole screen's job is to be trusted, so a diagnostic line must not appear in it
    // dressed as a runtime about to be removed.
    let noise = "\
Looking for unused refs...
error: Nothing matches
Warning: this is not a ref
Proceed with these changes to the system installation? [Y/n]:
1. [-] notareverse dns entry here
";
    assert!(parse_unused_refs(noise, Installation::System).is_empty());
}

#[test]
fn garbled_input_does_not_panic() {
    for bad in [
        "\u{0}\u{1}\u{2}",
        "1.",
        "1. [",
        " 1. [-] ",
        "///",
        "a/b/c/d/e",
        &"x".repeat(10_000),
    ] {
        let _ = parse_unused_refs(bad, Installation::User);
    }
}

#[test]
fn converts_flatpaks_human_sizes_back_to_bytes() {
    let sizes = parse_ref_sizes(REF_SIZES);

    // Flatpak formats with SI units via GLib, so kB is 1000 bytes and not 1024.
    assert!(sizes.contains(&("org.gtk.Gtk3theme.Yaru/3.22".to_string(), 744_400)));
    assert!(sizes.contains(&("org.freedesktop.Sdk/25.08".to_string(), 1_700_000_000)));
}

#[test]
fn an_unparseable_size_is_skipped_rather_than_invented() {
    let sizes = parse_ref_sizes("org.example.App/x86_64/stable\tunknown\n");
    assert!(sizes.is_empty());
}

#[test]
fn sizes_attach_to_the_refs_they_belong_to() {
    let mut refs = parse_unused_refs(TRANSACTION_TABLE, Installation::System);
    attach_sizes(&mut refs, &parse_ref_sizes(REF_SIZES));

    let gl = &refs[0];
    assert_eq!(
        gl.display_ref(),
        "org.freedesktop.Platform.GL.default/25.08"
    );
    assert_eq!(gl.size_bytes, Some(457_000_000));

    // codecs-extra is not in the size table. It must stay None: a screen whose job is to be
    // trusted must show a blank rather than a plausible-looking invented number.
    assert_eq!(refs[1].size_bytes, None);
}

#[test]
fn installation_flags_are_the_ones_flatpak_expects() {
    assert_eq!(Installation::User.flag(), "--user");
    assert_eq!(Installation::System.flag(), "--system");
}
