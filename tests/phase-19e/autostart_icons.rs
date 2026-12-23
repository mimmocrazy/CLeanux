//! Phase 19E — `Icon=` on autostart entries.
//!
//! The startup rows grew an application icon, and the only place the name for it can come
//! from is the `.desktop` file itself. This crate's job stops at reading that name: turning
//! `Icon=nextcloud` into pixels means walking the session's icon theme, which is the caller's
//! problem and is covered by the Phase 1 icon-resolution tests.
//!
//! So what is tested here is the parse and nothing else, including the two ways a file can
//! decline to name an icon.

use cleanux_startup::parse_desktop_entry;

fn parse(text: &str) -> cleanux_startup::AutostartEntry {
    parse_desktop_entry(text, "example.desktop").expect("fixture should parse")
}

#[test]
fn reads_the_icon_name() {
    let entry = parse("[Desktop Entry]\nName=Nextcloud\nExec=/usr/bin/nextcloud\nIcon=nextcloud\n");

    assert_eq!(entry.icon.as_deref(), Some("nextcloud"));
}

#[test]
fn keeps_an_absolute_path_verbatim() {
    // Snaps write a path rather than a theme name. The resolver handles both, so the parser
    // must not try to be clever and normalise one into the other.
    let entry = parse(
        "[Desktop Entry]\nName=Code\nExec=/snap/bin/code\nIcon=/snap/code/current/meta/gui/vscode.png\n",
    );

    assert_eq!(
        entry.icon.as_deref(),
        Some("/snap/code/current/meta/gui/vscode.png")
    );
}

#[test]
fn a_file_with_no_icon_line_has_no_icon() {
    let entry = parse("[Desktop Entry]\nName=Nextcloud\nExec=/usr/bin/nextcloud\n");

    assert_eq!(entry.icon, None);
}

#[test]
fn an_empty_icon_line_is_the_same_as_no_line() {
    // `Icon=` with nothing after it is legal and means nothing is named. Passing "" down to
    // the resolver would send it looking for a file called `.png`.
    let entry = parse("[Desktop Entry]\nName=Nextcloud\nExec=/usr/bin/nextcloud\nIcon=\n");

    assert_eq!(entry.icon, None);
}

#[test]
fn surrounding_whitespace_is_trimmed() {
    let entry =
        parse("[Desktop Entry]\nName=Nextcloud\nExec=/usr/bin/nextcloud\nIcon=  nextcloud  \n");

    assert_eq!(entry.icon.as_deref(), Some("nextcloud"));
}

#[test]
fn a_localised_icon_key_is_ignored() {
    // `Icon[it]=` is a translation of the icon name, which is a thing the spec allows and
    // almost nothing does. The unlocalised key is the one that identifies the entry.
    let entry = parse(
        "[Desktop Entry]\nName=Nextcloud\nExec=/usr/bin/nextcloud\nIcon[it]=nextcloud-it\nIcon=nextcloud\n",
    );

    assert_eq!(entry.icon.as_deref(), Some("nextcloud"));
}

#[test]
fn an_icon_named_only_in_another_section_is_not_read() {
    // Desktop actions live in their own group and can carry their own `Icon=`. Only the
    // `[Desktop Entry]` group describes the entry itself.
    let entry = parse(
        "[Desktop Entry]\nName=Nextcloud\nExec=/usr/bin/nextcloud\n\n[Desktop Action Quit]\nIcon=application-exit\n",
    );

    assert_eq!(entry.icon, None);
}

#[test]
fn the_resolved_image_starts_out_empty() {
    // The parser never fills this in: it reads files, it does not walk icon themes. A value
    // here would mean the crate had grown a dependency it deliberately does not have.
    let entry = parse("[Desktop Entry]\nName=Nextcloud\nExec=/usr/bin/nextcloud\nIcon=nextcloud\n");

    assert_eq!(entry.icon_data_uri, None);
}
