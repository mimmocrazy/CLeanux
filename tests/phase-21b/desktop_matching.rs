//! Phase 21B — matching a running process to the `.desktop` entry that names and illustrates it.
//!
//! Phase 1 built the grouping cascade and Phase 19E finally drew the icons it produces. Doing
//! that exposed how rarely an icon was produced at all: on a real desktop, 3 of 30 user
//! applications had one. The rendering was fine and the icon *resolver* was fine — almost no
//! group was ever handed an icon name to resolve.
//!
//! Three misses were reproduced on that machine and each one gets a fixture here:
//!
//! - **Visual Studio Code**, keyed `snap:code`, because a `snap:` key was never looked up.
//! - **Update Notifier**, keyed `desktop:update\x2dnotifier`, because the id arrives
//!   systemd-escaped and the escaped form matches nothing.
//! - **applications with no `Exec=` match at all**, which now guess an icon name from the
//!   displayed name rather than giving up.
//!
//! Everything runs against fixtures under `tests/phase-21b/fixtures/`: a hand-built `/proc`
//! snapshot, a corpus of `.desktop` files and a one-pixel icon. Nothing here reads the live
//! `/proc`, the machine's real `/usr/share/applications` or its icon theme — those differ per
//! distribution and would make the suite pass or fail on which desktop happens to be installed.

use std::path::{Path, PathBuf};

use cleanux_procs::icons::IconSearchPath;
use cleanux_procs::{
    group_processes, resolve_icon, AppGroup, DesktopEntry, DesktopIndex, FixtureSource, ProcSource,
};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/phase-21b/fixtures")
}

fn index() -> DesktopIndex {
    let base = fixtures().join("applications");
    DesktopIndex::from_dirs(&[base.join("system"), base.join("snap")])
}

fn groups() -> Vec<AppGroup> {
    let processes = FixtureSource::new(fixtures().join("proc-snapshot")).snapshot();
    group_processes(&processes, &index())
}

fn find<'a>(groups: &'a [AppGroup], name: &str) -> &'a AppGroup {
    groups
        .iter()
        .find(|group| group.name == name)
        .unwrap_or_else(|| {
            let names: Vec<&str> = groups.iter().map(|g| g.name.as_str()).collect();
            panic!("no group named {name:?}; got {names:?}")
        })
}

fn search() -> IconSearchPath {
    IconSearchPath {
        theme: None,
        theme_roots: Vec::new(),
        flat_dirs: vec![fixtures().join("icon-theme/pixmaps")],
    }
}

#[test]
fn the_fixtures_actually_loaded() {
    // A fixture corpus that silently fails to load would make every other test in this file
    // pass for the wrong reason.
    let processes = FixtureSource::new(fixtures().join("proc-snapshot")).snapshot();

    assert_eq!(processes.len(), 5, "proc snapshot did not load");
    assert_eq!(index().len(), 6, "desktop corpus did not load");
}

#[test]
fn a_systemd_escaped_desktop_id_resolves() {
    // `app-gnome-update\x2dnotifier-1002.scope`. systemd builds unit names out of dashes, so
    // any desktop id containing one arrives escaped — and `update\x2dnotifier` matches nothing
    // in an index keyed by file name. Before the unescape this group was called "Python3",
    // after its first process, and carried no icon.
    let groups = groups();

    let notifier = find(&groups, "Update Notifier");

    assert_eq!(notifier.key, "desktop:update-notifier");
    assert_eq!(notifier.icon.as_deref(), Some("update-notifier"));
}

#[test]
fn unescaping_happens_after_the_separators_have_been_read() {
    // The ordering is the whole point of the escaping. Unescaping first would turn the escaped
    // dash into a separator the scope parser then acts on, and `-notifier-1002` would be read
    // as the trailing pid segment.
    let groups = groups();

    assert!(
        groups.iter().all(|group| group.key != "desktop:update"),
        "the escaped dash was decoded before the scope was parsed"
    );
}

#[test]
fn a_snap_key_finds_its_entry() {
    // snapd writes `<snap>_<app>.desktop`, so the id is never the snap name on its own. The
    // group is keyed `snap:code` and the entry is `code_code`; nothing joined the two.
    let groups = groups();

    let code = find(&groups, "Visual Studio Code");

    assert_eq!(code.key, "snap:code");
    assert_eq!(
        code.icon.as_deref(),
        Some("/snap/code/current/meta/gui/vscode.png"),
        "the entry's own icon should win over any guess made from the name"
    );
}

#[test]
fn the_snap_lookup_skips_no_display_entries() {
    // `firmware-updater` has no `<name>_<name>` entry, so the lookup falls back to the first
    // id under the `firmware-updater_` prefix. `_aaa-helper` sorts before `_firmware-updater-app`
    // and is `NoDisplay=true`: plumbing, not the application. Picking it would name the group
    // after a helper the user never launched.
    let groups = groups();

    let updater = find(&groups, "Firmware Updater");

    assert_eq!(updater.key, "snap:firmware-updater");
    assert!(
        !groups.iter().any(|g| g.name == "Firmware Updater Helper"),
        "a NoDisplay entry was used to name a group"
    );
}

#[test]
fn the_principal_app_wins_over_a_lexicographically_earlier_sibling() {
    // Unit-level, because the fixture above cannot show both branches at once: `code` has an
    // `_aaa`-style sibling only in the sense that `code_code-url-handler` sorts *after* it. The
    // convention is that a snap's principal app shares the snap's name, so `<name>_<name>` is
    // tried before any prefix scan rather than falling out of the sort order by luck.
    let mut index = DesktopIndex::default();
    index.insert(entry("demo_aaa", "Sorted First", false));
    index.insert(entry("demo_demo", "The Principal App", false));

    let found = index.by_snap("demo").expect("no entry for snap `demo`");

    assert_eq!(found.name, "The Principal App");
}

#[test]
fn a_no_display_principal_falls_through_to_the_prefix_scan() {
    // A snap whose `<name>_<name>` entry is hidden still has a real application somewhere under
    // the prefix. Stopping at the hidden one would be worse than not looking at all.
    let mut index = DesktopIndex::default();
    index.insert(entry("demo_demo", "Hidden Plumbing", true));
    index.insert(entry("demo_viewer", "Demo Viewer", false));

    let found = index.by_snap("demo").expect("no entry for snap `demo`");

    assert_eq!(found.name, "Demo Viewer");
}

#[test]
fn a_snap_with_nothing_indexed_matches_nothing() {
    // The prefix is `<name>_`, not `<name>`: `code` must not match `codex_codex`, and an empty
    // name must not match every entry that happens to contain an underscore.
    let mut index = DesktopIndex::default();
    index.insert(entry("codex_codex", "Codex", false));

    assert!(
        index.by_snap("code").is_none(),
        "prefix matched too loosely"
    );
    assert!(index.by_snap("").is_none(), "an empty snap name matched");
}

#[test]
fn a_binary_name_icon_resolves_when_no_desktop_entry_exists() {
    // Plenty of applications ship `/usr/share/pixmaps/<binary>.png` without a matching `Exec=`
    // anywhere. The group keeps the name it already had — this changes only whether an icon is
    // offered — and the guess is the displayed name lowercased.
    let groups = groups();

    let gimp = find(&groups, "Gimp");

    assert_eq!(gimp.icon.as_deref(), Some("gimp"));
    assert!(
        resolve_icon("gimp", &search()).is_some(),
        "the guessed name did not resolve against the icon search path"
    );
}

#[test]
fn the_guess_comes_from_the_name_and_never_from_a_member_binary() {
    // Update Notifier's first process is `/usr/bin/python3`. Guessing from a member's executable
    // would hand it the Python logo: a wrong-but-plausible icon, which is the exact failure this
    // module was written to avoid. An icon derived from the displayed name can only ever be
    // wrong in the same way the name is already wrong.
    let groups = groups();

    assert_eq!(
        find(&groups, "Update Notifier").icon.as_deref(),
        Some("update-notifier")
    );
    assert!(
        groups.iter().all(|g| g.icon.as_deref() != Some("python3")),
        "an icon name was taken from a member executable"
    );
}

#[test]
fn a_group_with_nothing_to_match_still_returns_none() {
    // `plaintool.desktop` names the application and ships no `Icon=` key, and "Plain Tool" has a
    // space in it — icon names in the theme directories are single tokens, so there is nothing
    // here that could even be tried. The monogram path stays reachable: inventing an icon would
    // be worse than admitting there is none.
    let groups = groups();

    let plain = find(&groups, "Plain Tool");

    assert!(
        plain.icon.is_none(),
        "guessed the icon name {:?} from a multi-word title",
        plain.icon
    );
    assert!(plain.icon_data_uri.is_none());
}

#[test]
fn an_unresolvable_guess_costs_nothing() {
    // The guess is offered unconditionally for single-token names, so most of them will miss.
    // That has to be free: a miss leaves `icon_data_uri` empty and the UI draws its monogram,
    // exactly as it did before this phase.
    assert!(resolve_icon("plaintool", &search()).is_none());
    assert!(groups().iter().all(|group| group.icon_data_uri.is_none()));
}

fn entry(id: &str, name: &str, no_display: bool) -> DesktopEntry {
    DesktopEntry {
        id: id.to_string(),
        name: name.to_string(),
        icon: Some(format!("{id}-icon")),
        exec_binary: None,
        startup_wm_class: None,
        no_display,
    }
}
