//! Phase 6 — the other two package managers.
//!
//! Both answer unprivileged, and both print tables meant for people. The snap parser inherits
//! Phase 4's rule about not addressing a row by fixed index, because a sideloaded snap has an
//! empty publisher column and the fields shift left.

use cleanux_updates::{
    flatpak_updates_args, parse_flatpak_updates, parse_snap_refresh_list, parse_snap_refresh_time,
    Installation,
};

fn fixture(name: &str) -> String {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/phase-6/fixtures/");
    std::fs::read_to_string(format!("{path}{name}"))
        .unwrap_or_else(|e| panic!("cannot read fixture {name}: {e}"))
}

#[test]
fn the_real_snap_list_from_this_machine_is_read() {
    let updates = parse_snap_refresh_list(&fixture("snap-refresh-list.txt"));

    assert_eq!(updates.len(), 2);
    assert_eq!(updates[0].name, "firefox");
    assert_eq!(updates[0].version, "153.0-1");
    assert_eq!(updates[0].revision, "8664");
    assert_eq!(updates[0].size, "270MB");
    assert_eq!(updates[0].publisher, "mozilla**");
}

#[test]
fn the_header_row_is_not_a_snap() {
    let updates = parse_snap_refresh_list(&fixture("snap-refresh-list.txt"));

    assert!(!updates.iter().any(|u| u.name == "Name"));
}

#[test]
fn a_sideloaded_snap_with_an_empty_publisher_column_is_read_correctly() {
    // The whole reason fields are addressed from both ends. With a fixed index, `hello` would
    // report its Notes as its publisher, or worse, be dropped.
    let updates = parse_snap_refresh_list(&fixture("snap-refresh-list-sideloaded.txt"));
    let hello = updates.iter().find(|u| u.name == "hello").expect("hello");

    assert_eq!(hello.revision, "x1");
    assert_eq!(hello.size, "20kB");
    assert_eq!(hello.publisher, "");
    assert_eq!(hello.notes, "-");
}

#[test]
fn a_snap_with_notes_keeps_both_publisher_and_notes() {
    let updates = parse_snap_refresh_list(&fixture("snap-refresh-list-sideloaded.txt"));
    let chromium = updates
        .iter()
        .find(|u| u.name == "chromium")
        .expect("chromium");

    assert_eq!(chromium.publisher, "canonical**");
    assert_eq!(chromium.notes, "classic");
}

#[test]
fn all_snaps_up_to_date_is_an_empty_list_not_a_row() {
    assert!(parse_snap_refresh_list(&fixture("snap-refresh-list-empty.txt")).is_empty());
}

#[test]
fn the_snap_refresh_schedule_is_read_so_the_ui_can_say_the_system_does_this_itself() {
    let schedule = parse_snap_refresh_time(&fixture("snap-refresh-time.txt"));

    assert_eq!(schedule.timer.as_deref(), Some("00:00~24:00/4"));
    assert_eq!(schedule.next.as_deref(), Some("today at 16:41 CEST"));
    assert_eq!(schedule.last.as_deref(), Some("today at 09:39 CEST"));
}

#[test]
fn a_time_value_containing_a_colon_is_not_truncated_at_it() {
    let schedule = parse_snap_refresh_time("next: today at 16:41 CEST\n");

    assert_eq!(schedule.next.as_deref(), Some("today at 16:41 CEST"));
}

#[test]
fn a_machine_with_no_schedule_reports_none_rather_than_a_guess() {
    let schedule = parse_snap_refresh_time("");

    assert_eq!(schedule.timer, None);
    assert_eq!(schedule.next, None);
}

#[test]
fn flatpak_updates_carry_the_installation_they_were_read_from() {
    for installation in [Installation::System, Installation::User] {
        let updates = parse_flatpak_updates(&fixture("flatpak-updates.txt"), installation);

        assert_eq!(updates.len(), 3);
        assert_eq!(updates[0].reference, "com.obsproject.Studio");
        assert_eq!(updates[0].version, "32.3.0");
        assert_eq!(updates[0].branch, "stable");
        assert!(updates.iter().all(|u| u.installation == installation));
    }
}

#[test]
fn each_installation_is_asked_only_for_columns_remote_ls_has() {
    // What `flatpak remote-ls --columns=help` lists. `installation` is not there, and asking for
    // it makes flatpak refuse the whole command.
    let known = [
        "name",
        "description",
        "application",
        "version",
        "branch",
        "arch",
        "origin",
        "ref",
        "commit",
        "runtime",
        "installed-size",
        "download-size",
        "options",
    ];

    for (installation, flag) in [
        (Installation::System, "--system"),
        (Installation::User, "--user"),
    ] {
        let args = flatpak_updates_args(installation);
        assert!(args.contains(&flag));

        let columns = args
            .iter()
            .find_map(|arg| arg.strip_prefix("--columns="))
            .expect("columns");
        for column in columns.split(',') {
            assert!(known.contains(&column), "remote-ls has no column {column}");
        }
    }
}

#[test]
fn no_flatpak_updates_is_an_empty_list() {
    assert!(
        parse_flatpak_updates(&fixture("flatpak-updates-empty.txt"), Installation::System)
            .is_empty()
    );
}

#[test]
fn a_ref_with_no_version_is_kept_with_an_empty_version_not_dropped() {
    // Runtimes routinely print an empty version column. Dropping them would understate what
    // the update actually touches.
    let updates = parse_flatpak_updates("org.kde.Platform\t\t5.15-25.08\n", Installation::System);

    assert_eq!(updates.len(), 1);
    assert_eq!(updates[0].version, "");
    assert_eq!(updates[0].branch, "5.15-25.08");
}

#[test]
fn garbled_tables_do_not_panic() {
    for text in ["", "\t\t\t", "\n\n", "one-column", "a\tb"] {
        let _ = parse_snap_refresh_list(text);
        let _ = parse_flatpak_updates(text, Installation::User);
        let _ = parse_snap_refresh_time(text);
    }
}
