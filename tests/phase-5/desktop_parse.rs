//! Phase 5 — reading `.desktop` autostart entries.
//!
//! The freedesktop format has more corners than it looks: locale-suffixed keys, several
//! groups per file, and two different keys that both sound like "off" but are not. Getting
//! any of them wrong means the list tells the user something untrue about their own machine.

use cleanux_startup::{parse_desktop_entry, set_desktop_key, AutostartEntry, AutostartSource};

fn parse(text: &str) -> AutostartEntry {
    parse_desktop_entry(text, "sample.desktop").expect("must parse")
}

#[test]
fn reads_a_real_entry() {
    // Copied from /etc/xdg/autostart/at-spi-dbus-bus.desktop on the development machine.
    let entry = parse(
        "[Desktop Entry]\n\
         Type=Application\n\
         Name=AT-SPI D-Bus Bus\n\
         Exec=/usr/libexec/at-spi-bus-launcher --launch-immediately\n\
         NoDisplay=true\n\
         X-GNOME-Autostart-Phase=Initialization\n",
    );

    assert_eq!(entry.name, "AT-SPI D-Bus Bus");
    assert_eq!(
        entry.exec,
        "/usr/libexec/at-spi-bus-launcher --launch-immediately"
    );
    assert!(entry.no_display);
    assert!(!entry.hidden);
}

#[test]
fn hidden_and_no_display_are_not_the_same_thing() {
    // NoDisplay means "do not show me in menus" — it still runs. Hidden means "pretend this
    // file is not here". Conflating them would let the UI claim something is off when it is
    // running every login.
    let no_display = parse("[Desktop Entry]\nName=A\nNoDisplay=true\n");
    assert!(no_display.no_display && !no_display.hidden);

    let hidden = parse("[Desktop Entry]\nName=A\nHidden=true\n");
    assert!(hidden.hidden && !hidden.no_display);
}

#[test]
fn boolean_values_are_read_case_insensitively_and_nothing_else_is_true() {
    assert!(parse("[Desktop Entry]\nHidden=TRUE\n").hidden);
    assert!(parse("[Desktop Entry]\nHidden=True\n").hidden);
    assert!(!parse("[Desktop Entry]\nHidden=false\n").hidden);
    assert!(!parse("[Desktop Entry]\nHidden=1\n").hidden);
    assert!(!parse("[Desktop Entry]\nHidden=\n").hidden);
}

#[test]
fn a_desktop_action_group_cannot_overwrite_the_entry() {
    // Actions have their own Name and Exec. Reading them as the entry's own would show the
    // user a command that is not what runs at login.
    let entry = parse(
        "[Desktop Entry]\n\
         Name=Real Entry\n\
         Exec=/usr/bin/real\n\
         Actions=new-window;\n\
         \n\
         [Desktop Action new-window]\n\
         Name=New Window\n\
         Exec=/usr/bin/real --new-window\n\
         Hidden=true\n",
    );

    assert_eq!(entry.name, "Real Entry");
    assert_eq!(entry.exec, "/usr/bin/real");
    assert!(!entry.hidden, "the action's Hidden must not leak upward");
}

#[test]
fn a_localised_key_does_not_replace_the_unlocalised_one() {
    let entry = parse(
        "[Desktop Entry]\n\
         Name=Screen Reader\n\
         Name[it]=Lettore di schermo\n\
         Name[de]=Bildschirmleser\n\
         Exec=/usr/bin/orca\n",
    );

    assert_eq!(entry.name, "Screen Reader");
}

#[test]
fn only_show_in_and_not_show_in_are_split_on_semicolons() {
    let entry = parse("[Desktop Entry]\nOnlyShowIn=GNOME;Unity;MATE;\nNotShowIn=KDE;\n");

    assert_eq!(entry.only_show_in, ["GNOME", "Unity", "MATE"]);
    assert_eq!(entry.not_show_in, ["KDE"]);
}

#[test]
fn an_entry_for_another_desktop_is_reported_as_not_applying() {
    // /etc/xdg/autostart/geoclue-demo-agent.desktop carries NotShowIn=GNOME; on this machine
    // it is listed but never runs, and saying otherwise would be inventing a problem.
    let gnome_only = parse("[Desktop Entry]\nOnlyShowIn=GNOME;\n");
    assert!(gnome_only.applies_to("GNOME"));
    assert!(!gnome_only.applies_to("KDE"));

    let not_gnome = parse("[Desktop Entry]\nNotShowIn=GNOME;\n");
    assert!(!not_gnome.applies_to("GNOME"));
    assert!(not_gnome.applies_to("KDE"));

    let unrestricted = parse("[Desktop Entry]\nName=A\n");
    assert!(unrestricted.applies_to("GNOME") && unrestricted.applies_to("KDE"));
}

#[test]
fn missing_fields_fall_back_without_inventing_anything() {
    let entry = parse_desktop_entry("[Desktop Entry]\nType=Application\n", "orca.desktop")
        .expect("must parse");

    // No Name: the filename is what we know, so the filename is what is shown.
    assert_eq!(entry.name, "orca.desktop");
    // No Exec: empty, not a guess at what it might have run.
    assert_eq!(entry.exec, "");
}

#[test]
fn comments_blank_lines_and_crlf_are_survivable() {
    let entry = parse(
        "# a comment\r\n\
         \r\n\
         [Desktop Entry]\r\n\
         # another\r\n\
         Name=Windows Line Endings\r\n\
         Hidden=true\r\n",
    );

    assert_eq!(entry.name, "Windows Line Endings");
    assert!(entry.hidden);
}

#[test]
fn a_file_with_no_desktop_entry_group_is_none_rather_than_an_empty_entry() {
    assert!(parse_desktop_entry("", "a.desktop").is_none());
    assert!(parse_desktop_entry("just some text\n", "a.desktop").is_none());
    assert!(parse_desktop_entry("[Desktop Action x]\nName=A\n", "a.desktop").is_none());
}

#[test]
fn the_source_defaults_to_system_and_is_decided_by_the_scan_not_the_parser() {
    assert_eq!(
        parse("[Desktop Entry]\nName=A\n").source,
        AutostartSource::System
    );
}

#[test]
fn setting_a_key_replaces_it_in_place_and_leaves_everything_else_alone() {
    let original = "[Desktop Entry]\n\
                    Name=A\n\
                    Hidden=false\n\
                    Exec=/usr/bin/a\n\
                    \n\
                    [Desktop Action x]\n\
                    Hidden=false\n";

    let updated = set_desktop_key(original, "Hidden", "true");

    assert!(updated.contains("Hidden=true\n"));
    assert!(updated.contains("Name=A\n"));
    assert!(updated.contains("Exec=/usr/bin/a\n"));
    // The action group's own key is untouched: only [Desktop Entry] is ours to change.
    assert!(updated.contains("[Desktop Action x]\nHidden=false\n"));
    assert_eq!(updated.matches("Hidden=true").count(), 1);
}

#[test]
fn setting_a_key_that_is_not_there_adds_it_inside_the_entry_group() {
    let updated = set_desktop_key(
        "[Desktop Entry]\nName=A\n\n[Desktop Action x]\nName=X\n",
        "Hidden",
        "true",
    );

    let entry_group = updated
        .split("[Desktop Action x]")
        .next()
        .expect("the entry group comes first");
    assert!(
        entry_group.contains("Hidden=true"),
        "the key must land in [Desktop Entry], not after another group: {updated:?}"
    );
}

#[test]
fn setting_a_key_on_a_file_with_no_groups_still_produces_a_usable_file() {
    let updated = set_desktop_key("", "Hidden", "true");
    assert_eq!(updated, "Hidden=true\n");
}
