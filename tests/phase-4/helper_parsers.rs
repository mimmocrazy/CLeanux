//! Phase 4 — the helper's own parsers, unit-tested inside the privileged binary.
//!
//! These two functions are the load-bearing half of Phase 4's guards. Everything else in
//! `remove_snap_revisions` is a comparison against what [`parse_disabled_snap_selectors`]
//! returns, so if this parser reports an **active** revision as disabled, the guard is
//! wrong no matter how carefully the comparison is written.
//!
//! They live inside the binary because that is where the code is: the helper deliberately
//! keeps its own minimal parsers rather than linking `cleanux-snap`, so an integration test
//! spawning the binary cannot reach them. The refusal path as a whole is covered from the
//! outside by `snap_guard.rs`.

use super::{parse_disabled_snap_selectors, parse_flatpak_transaction_refs};

/// Captured from a real `snap list --all --color=never --unicode=never`.
const SNAP_LIST: &str = "\
Name                       Version                         Rev    Tracking         Publisher           Notes
bare                       1.0                             5      latest/stable    canonical**         base
bitwarden                  2026.4.0                        159    latest/stable    bitwarden**         -
brave                      1.92.143                        658    latest/stable    brave**             disabled
brave                      1.92.144                        661    latest/stable    brave**             -
code                       1b6a1881                        253    latest/stable    vscode**            classic
code                       8a7abeba                        252    latest/stable    vscode**            disabled,classic
core22                     20260225                        2411   latest/stable    canonical**         base
snapd                      2.76                            27406  latest/stable    canonical**         snapd
teams-for-linux            2.11.1                          2015   latest/stable    ismaelmartinez      disabled
teams-for-linux            2.13.0                          2141   latest/stable    ismaelmartinez      -
";

#[test]
fn finds_exactly_the_disabled_revisions() {
    let disabled = parse_disabled_snap_selectors(SNAP_LIST);

    assert_eq!(
        disabled,
        vec!["brave:658", "code:252", "teams-for-linux:2015"],
        "the guard must see every disabled revision and nothing else"
    );
}

#[test]
fn never_reports_an_active_revision() {
    let disabled = parse_disabled_snap_selectors(SNAP_LIST);

    // The revisions actually in use. If any of these appears, the guard would let the user
    // delete the version of the app they are running.
    for active in [
        "brave:661",
        "code:253",
        "teams-for-linux:2141",
        "snapd:27406",
    ] {
        assert!(
            !disabled.contains(&active.to_string()),
            "CRITICAL: {active} is active but the guard reported it as removable"
        );
    }
}

#[test]
fn reads_notes_as_comma_separated_tokens() {
    // `disabled,classic` is a real value: a disabled revision of a classic-confinement
    // snap. Splitting on the comma is what makes it count.
    let disabled = parse_disabled_snap_selectors(SNAP_LIST);
    assert!(disabled.contains(&"code:252".to_string()));
}

#[test]
fn a_note_that_merely_contains_the_word_is_not_a_token() {
    let text = "\
Name       Version   Rev    Tracking         Publisher     Notes
someapp    1.0       12     latest/stable    someone       not-disabled
otherapp   1.0       13     latest/stable    someone       disabledish
";
    assert!(
        parse_disabled_snap_selectors(text).is_empty(),
        "only an exact 'disabled' token may count, never a substring"
    );
}

#[test]
fn skips_the_header_row() {
    let disabled = parse_disabled_snap_selectors(SNAP_LIST);
    assert!(!disabled.iter().any(|entry| entry.starts_with("Name:")));
}

#[test]
fn handles_a_sideloaded_revision() {
    // Sideloaded snaps have an empty publisher column and an `x`-prefixed revision.
    let text = "\
Name       Version   Rev    Tracking         Publisher     Notes
mytest     1.0       x1     -                             disabled
";
    assert_eq!(parse_disabled_snap_selectors(text), vec!["mytest:x1"]);
}

#[test]
fn empty_and_garbled_input_yield_nothing_rather_than_panicking() {
    assert!(parse_disabled_snap_selectors("").is_empty());
    assert!(parse_disabled_snap_selectors("\n\n\n").is_empty());
    assert!(parse_disabled_snap_selectors("a b").is_empty());
    assert!(parse_disabled_snap_selectors("\u{0}\u{1}garbage \t \t").is_empty());
}

#[test]
fn extracts_refs_from_a_flatpak_transaction_table() {
    let table = "

        ID                                         Branch          Op
 1. [-] org.freedesktop.Platform.GL.default        25.08           r
 2. [-] org.freedesktop.Sdk                        25.08           r

Proceed with these changes to the system installation? [Y/n]:
";

    assert_eq!(
        parse_flatpak_transaction_refs(table),
        vec![
            "org.freedesktop.Platform.GL.default/25.08",
            "org.freedesktop.Sdk/25.08"
        ],
        "the audit trail must name every ref, and only refs"
    );
}

#[test]
fn prose_and_prompts_never_become_refs() {
    let noise = "\
Nothing unused to uninstall
Looking for unused refs...
error: this is a message, not a table
";
    assert!(
        parse_flatpak_transaction_refs(noise).is_empty(),
        "a line of prose must never be recorded as something about to be deleted"
    );
}
