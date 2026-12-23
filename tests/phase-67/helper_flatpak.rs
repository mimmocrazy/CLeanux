//! Phase 67 — flatpak's answers to the helper, captured through a pipe from 1.14.6 and 1.16.6.
//!
//! The phase 4 table came from a terminal. Without one there is no `[-]`, and an update prints no
//! table at all: the helper cleaned nothing and always reported zero updates.

use super::{parse_flatpak_transaction_refs, parse_flatpak_updated_refs};

#[test]
fn a_row_without_the_marker_is_read() {
    let piped = "\n\n 1.\t   \torg.qa.Platform\t1\tr\n\nProceed with these changes to the system installation? [Y/n]: n\n";
    assert_eq!(parse_flatpak_transaction_refs(piped), ["org.qa.Platform/1"]);
}

#[test]
fn without_the_marker_only_a_removal_counts() {
    let noise = "1.\n2. [-]\n3. org.qa.Platform\n4. org.qa.Platform 1 i\n5. org.qa.Platform is in use\n6. see ../x r\n";
    assert!(parse_flatpak_transaction_refs(noise).is_empty());
}

#[test]
fn an_update_reports_what_it_updated() {
    let piped = "Updating runtime/org.qa.Platform/x86_64/1\nUpdating app/org.qa.App/x86_64/1\n";
    assert_eq!(
        parse_flatpak_updated_refs(piped),
        ["org.qa.Platform/1", "org.qa.App/1"]
    );
}

#[test]
fn nothing_else_is_reported_as_an_update() {
    let noise = "Looking for updates...\nNothing to do.\nUpdating appstream data\nInstalling app/org.qa.App/x86_64/1\nUpdating app/word/x86_64/1\nUpdating app/org.qa.App\n";
    assert!(parse_flatpak_updated_refs(noise).is_empty());
}
