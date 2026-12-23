//! Phase 5 — the pure functions behind the system-unit guard.
//!
//! These are private to the helper binary, so they are reached the same way Phase 4 reaches
//! its parsers: an `#[path]` module inside `main.rs`. Everything here decides whether a
//! request is refused, and none of it runs `systemctl` — the state it reasons about arrives
//! as a captured fixture.

use super::{
    describe_state_refusal, enablement_note, fragment_is_a_unit_file, parse_unit_properties,
};

use cleanux_protocol::is_protected_unit;

const SHOW_FIXTURE: &str = include_str!("fixtures/show-system.txt");

fn properties_for(unit: &str) -> std::collections::BTreeMap<String, String> {
    // `systemctl show a b c` writes one blank-line-separated block per unit; each block is
    // what `read_unit_properties` would see for a single unit.
    SHOW_FIXTURE
        .split("\n\n")
        .map(parse_unit_properties)
        .find(|block| block.get("Id").map(String::as_str) == Some(unit))
        .unwrap_or_else(|| panic!("{unit} is not in the fixture"))
}

#[test]
fn reads_the_properties_the_guards_depend_on() {
    let cups = properties_for("cups.service");

    assert_eq!(
        cups.get("UnitFileState").map(String::as_str),
        Some("enabled")
    );
    assert_eq!(
        cups.get("FragmentPath").map(String::as_str),
        Some("/usr/lib/systemd/system/cups.service")
    );
}

#[test]
fn the_resolved_id_is_what_the_second_check_sees() {
    // The fixture was captured by asking for `display-manager.service`; systemd answered
    // `Id=gdm.service`. A guard comparing only the string the caller sent would sail straight
    // past the protected list, which is the hole this pairing closes.
    let blocks: Vec<_> = SHOW_FIXTURE
        .split("\n\n")
        .map(parse_unit_properties)
        .collect();
    let resolved: Vec<&str> = blocks
        .iter()
        .filter_map(|block| block.get("Id").map(String::as_str))
        .collect();

    assert!(resolved.contains(&"gdm.service"));
    assert!(!resolved.contains(&"display-manager.service"));
    assert!(
        is_protected_unit("gdm.service"),
        "the resolved name must be the one that trips the list"
    );
}

#[test]
fn a_repeated_key_keeps_the_first_occurrence() {
    // Otherwise a second `Id=` line in systemctl's output would be a way to have the guards
    // check one unit while the command acts on another.
    let properties = parse_unit_properties(
        "Id=cups.service\nUnitFileState=enabled\nId=dbus.service\nUnitFileState=static\n",
    );

    assert_eq!(properties["Id"], "cups.service");
    assert_eq!(properties["UnitFileState"], "enabled");
}

#[test]
fn a_line_with_no_separator_is_skipped_rather_than_guessed_at() {
    let properties = parse_unit_properties("Id=cups.service\nnonsense\n\nFragmentPath=\n");

    assert_eq!(properties["Id"], "cups.service");
    assert_eq!(properties["FragmentPath"], "");
    assert_eq!(properties.len(), 2);
}

#[test]
fn a_value_containing_an_equals_sign_survives_intact() {
    let properties = parse_unit_properties("Environment=FOO=bar baz=qux\n");
    assert_eq!(properties["Environment"], "FOO=bar baz=qux");
}

#[test]
fn crlf_does_not_end_up_inside_a_value() {
    // A trailing carriage return in `UnitFileState` would make the state comparison fail for
    // every unit, and the reason would be invisible in the message.
    let properties = parse_unit_properties("Id=cups.service\r\nUnitFileState=enabled\r\n");
    assert_eq!(properties["UnitFileState"], "enabled");
}

#[test]
fn only_real_unit_directories_are_accepted() {
    for fragment in [
        "/etc/systemd/system/cups.service",
        "/run/systemd/system/generated.service",
        "/lib/systemd/system/cups.service",
        "/usr/lib/systemd/system/cups.service",
    ] {
        assert!(
            fragment_is_a_unit_file(fragment),
            "{fragment} is legitimate"
        );
    }
}

#[test]
fn a_fragment_path_outside_the_unit_directories_is_refused() {
    for fragment in [
        "",
        "/tmp/evil.service",
        "/home/me/.config/systemd/user/mine.service",
        "/etc/systemd/system/../../../tmp/evil.service",
        // A sibling directory whose name merely begins the same way: the trailing slash in
        // every root is what stops this one.
        "/etc/systemd/systemd-evil/x.service",
        "/usr/lib/systemd/systemx/cups.service",
        "relative/path.service",
    ] {
        assert!(
            !fragment_is_a_unit_file(fragment),
            "{fragment:?} must not be accepted as a unit file"
        );
    }
}

#[test]
fn every_state_systemd_reports_gets_an_explanation_in_plain_words() {
    let cases = [
        ("static", "no [Install] section"),
        ("masked", "systemctl unmask"),
        ("masked-runtime", "systemctl unmask"),
        ("generated", "generator"),
        ("alias", "alias"),
        ("indirect", "indirectly"),
        ("", "no enablement state"),
    ];

    for (state, expected) in cases {
        let message = describe_state_refusal("thing.service", state, false);
        assert!(
            message.contains(expected),
            "state {state:?} must be explained, not merely refused; got {message:?}"
        );
        assert!(message.contains("thing.service"));
    }
}

#[test]
fn a_state_systemd_adds_later_is_refused_rather_than_assumed_safe() {
    let message = describe_state_refusal("thing.service", "something-new", false);
    assert!(message.contains("something-new"));
    assert!(message.contains("will not change"));
}

#[test]
fn asking_for_a_change_that_has_already_happened_says_so() {
    assert!(describe_state_refusal("a.service", "enabled", true).contains("already enabled"));
    assert!(describe_state_refusal("a.service", "disabled", false).contains("already disabled"));
}

#[test]
fn disabling_a_socket_activated_unit_says_it_can_still_run() {
    // The honest core of this phase. `cups.service` is TriggeredBy cups.socket and cups.path,
    // so disabling it does not stop it starting — and no consumer tool says this.
    let note = enablement_note("cups.service", false, &properties_for("cups.service"))
        .expect("a note is always given");

    assert!(
        note.contains("cups.socket"),
        "the trigger must be named: {note}"
    );
    assert!(note.contains("still activates it on demand"));
    assert!(note.contains("Nothing was stopped"));
}

#[test]
fn disabling_an_ordinary_unit_says_it_is_not_stopped() {
    let mut properties = properties_for("cups.service");
    properties.insert("TriggeredBy".to_string(), String::new());

    let note = enablement_note("cups.service", false, &properties).expect("a note is always given");

    assert!(note.contains("will not start at the next boot"));
    assert!(
        note.contains("keeps running"),
        "disable is not stop, and the user must be told: {note}"
    );
    assert!(!note.contains("still activates it on demand"));
}

#[test]
fn enabling_says_nothing_was_started() {
    let note = enablement_note("cups.service", true, &properties_for("cups.service"))
        .expect("a note is always given");

    assert!(note.contains("will start at the next boot"));
    assert!(note.contains("Nothing was started now"));
}
