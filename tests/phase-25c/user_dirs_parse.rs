//! Phase 25C — `cleanux_bigfiles::parse_user_dirs`.
//!
//! No real `~/.config/user-dirs.dirs` is ever read here: every case is a literal string,
//! standing in for what that file could contain, per the project's isolation rule.

use std::path::PathBuf;

use cleanux_bigfiles::{parse_user_dirs, BigFileFolder};

fn home() -> PathBuf {
    PathBuf::from("/home/test-user")
}

#[test]
fn a_realistic_user_dirs_file_resolves_every_known_folder() {
    let contents = r#"
# This file is written by xdg-user-dirs-update
# If you want to change or add directories, just edit the line you're
# interested in. All local changes will be retained on the next run.
XDG_DESKTOP_DIR="$HOME/Desktop"
XDG_DOWNLOAD_DIR="$HOME/Downloads"
XDG_TEMPLATES_DIR="$HOME/Templates"
XDG_PUBLICSHARE_DIR="$HOME/Public"
XDG_DOCUMENTS_DIR="$HOME/Documents"
XDG_MUSIC_DIR="$HOME/Music"
XDG_PICTURES_DIR="$HOME/Pictures"
XDG_VIDEOS_DIR="$HOME/Videos"
"#;

    let result = parse_user_dirs(contents, &home());

    assert_eq!(
        result.get(&BigFileFolder::Download),
        Some(&home().join("Downloads"))
    );
    assert_eq!(
        result.get(&BigFileFolder::Documents),
        Some(&home().join("Documents"))
    );
    assert_eq!(
        result.get(&BigFileFolder::Music),
        Some(&home().join("Music"))
    );
    assert_eq!(
        result.get(&BigFileFolder::Pictures),
        Some(&home().join("Pictures"))
    );
    assert_eq!(
        result.get(&BigFileFolder::Videos),
        Some(&home().join("Videos"))
    );
    assert_eq!(
        result.get(&BigFileFolder::Desktop),
        Some(&home().join("Desktop"))
    );
    // Templates/PublicShare are parsed by nothing — this crate has no key for either, by design.
    assert_eq!(result.len(), 6);
}

#[test]
fn a_localized_folder_name_is_honoured() {
    let contents = r#"XDG_DOWNLOAD_DIR="$HOME/Scaricati""#;

    let result = parse_user_dirs(contents, &home());

    assert_eq!(
        result.get(&BigFileFolder::Download),
        Some(&home().join("Scaricati"))
    );
}

#[test]
fn comment_and_blank_lines_are_ignored() {
    let contents = "\n# a comment\n\nXDG_MUSIC_DIR=\"$HOME/Music\"\n\n# trailing\n";

    let result = parse_user_dirs(contents, &home());

    assert_eq!(result.len(), 1);
    assert_eq!(
        result.get(&BigFileFolder::Music),
        Some(&home().join("Music"))
    );
}

#[test]
fn a_key_absent_from_the_file_is_absent_from_the_result() {
    let contents = r#"XDG_DOWNLOAD_DIR="$HOME/Downloads""#;

    let result = parse_user_dirs(contents, &home());

    assert_eq!(result.len(), 1);
    assert!(!result.contains_key(&BigFileFolder::Videos));
}

#[test]
fn an_unknown_key_is_ignored() {
    let contents = "XDG_TEMPLATES_DIR=\"$HOME/Templates\"\nXDG_PUBLICSHARE_DIR=\"$HOME/Public\"\n";

    let result = parse_user_dirs(contents, &home());

    assert!(result.is_empty());
}

#[test]
fn garbled_lines_never_panic_and_are_simply_skipped() {
    let contents = "not a valid line at all\n=\nXDG_DOWNLOAD_DIR\n\"just a quoted string\"\n====\n";

    let result = parse_user_dirs(contents, &home());

    assert!(result.is_empty(), "{result:?}");
}

#[test]
fn a_bare_home_value_resolves_to_home_itself() {
    let contents = r#"XDG_DESKTOP_DIR="$HOME""#;

    let result = parse_user_dirs(contents, &home());

    assert_eq!(result.get(&BigFileFolder::Desktop), Some(&home()));
}

#[test]
fn a_value_not_relative_to_home_is_kept_literally() {
    let contents = r#"XDG_MUSIC_DIR="/mnt/data/Music""#;

    let result = parse_user_dirs(contents, &home());

    assert_eq!(
        result.get(&BigFileFolder::Music),
        Some(&PathBuf::from("/mnt/data/Music"))
    );
}

#[test]
fn an_empty_file_resolves_nothing() {
    let result = parse_user_dirs("", &home());
    assert!(result.is_empty());
}

#[test]
fn whitespace_around_the_key_and_value_is_tolerated() {
    let contents = "  XDG_DOWNLOAD_DIR = \"$HOME/Downloads\"  \n";

    let result = parse_user_dirs(contents, &home());

    assert_eq!(
        result.get(&BigFileFolder::Download),
        Some(&home().join("Downloads"))
    );
}

/// Sanity check that every folder this crate covers actually has a resolvable line in a
/// realistic file — if a new `BigFileFolder` variant is ever added without a matching
/// `xdg_key` arm, this is the test that would start failing instead of silently doing nothing.
#[test]
fn every_folder_has_a_working_key() {
    let contents = concat!(
        "XDG_DOWNLOAD_DIR=\"$HOME/Downloads\"\n",
        "XDG_DOCUMENTS_DIR=\"$HOME/Documents\"\n",
        "XDG_MUSIC_DIR=\"$HOME/Music\"\n",
        "XDG_PICTURES_DIR=\"$HOME/Pictures\"\n",
        "XDG_VIDEOS_DIR=\"$HOME/Videos\"\n",
        "XDG_DESKTOP_DIR=\"$HOME/Desktop\"\n",
    );

    let result = parse_user_dirs(contents, &home());

    for folder in cleanux_bigfiles::ALL_FOLDERS {
        assert!(result.contains_key(&folder), "{folder:?} was not resolved");
    }
}
