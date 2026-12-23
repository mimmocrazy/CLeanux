//! Phase 5 — parsing what systemd tells us.
//!
//! Every fixture here was captured from a live machine (`tests/phase-5/fixtures/`), so these
//! tests run against systemd's real output rather than against output invented to match the
//! parser. No test in this file runs `systemctl`.

use std::path::Path;

use cleanux_startup::{parse_blame, parse_show_blocks, parse_unit_files, Scope, UnitState};

const SYSTEM_JSON: &str = include_str!("fixtures/list-unit-files-system.json");
const USER_JSON: &str = include_str!("fixtures/list-unit-files-user.json");
const SHOW: &str = include_str!("fixtures/show-system.txt");
const BLAME: &str = include_str!("fixtures/blame-system.txt");

#[test]
fn parses_a_real_unit_file_listing() {
    let units = parse_unit_files(SYSTEM_JSON, Scope::System).expect("the fixture must parse");

    assert!(units.len() > 50, "a desktop has hundreds of unit files");
    let cups = units
        .iter()
        .find(|unit| unit.id == "cups.service")
        .expect("cups.service is in the fixture");
    assert_eq!(cups.state, UnitState::Enabled);
    assert_eq!(cups.scope, Scope::System);
}

#[test]
fn keeps_only_services_and_timers() {
    let units = parse_unit_files(SYSTEM_JSON, Scope::System).expect("the fixture must parse");

    let has_extension = |id: &str, ext: &str| {
        Path::new(id)
            .extension()
            .is_some_and(|found| found.eq_ignore_ascii_case(ext))
    };
    assert!(units
        .iter()
        .all(|unit| has_extension(&unit.id, "service") || has_extension(&unit.id, "timer")));
    assert!(units.iter().any(|unit| has_extension(&unit.id, "timer")));
}

#[test]
fn every_unit_state_systemd_uses_is_recognised() {
    let units = parse_unit_files(SYSTEM_JSON, Scope::System).expect("the fixture must parse");

    // `Other` is the escape hatch for a state systemd adds in a future release. On a fixture
    // captured today nothing should be landing in it.
    let unknown: Vec<&str> = units
        .iter()
        .filter(|unit| matches!(unit.state, UnitState::Other(_)))
        .map(|unit| unit.id.as_str())
        .collect();
    assert!(
        unknown.is_empty(),
        "unrecognised unit states in the fixture: {unknown:?}"
    );
}

#[test]
fn only_enabled_and_disabled_are_changeable() {
    assert!(UnitState::Enabled.is_changeable());
    assert!(UnitState::Disabled.is_changeable());

    for state in [
        UnitState::Static,
        UnitState::Masked,
        UnitState::Generated,
        UnitState::Alias,
        UnitState::Indirect,
        UnitState::Other("something-new".to_string()),
    ] {
        assert!(
            !state.is_changeable(),
            "{state:?} must not offer an enablement switch"
        );
    }
}

#[test]
fn a_protected_unit_is_flagged_before_the_user_clicks_anything() {
    let units = parse_unit_files(SYSTEM_JSON, Scope::System).expect("the fixture must parse");

    let journald = units
        .iter()
        .find(|unit| unit.id == "systemd-journald.service")
        .expect("journald is in the fixture");
    assert!(journald.protected);

    let cups = units
        .iter()
        .find(|unit| unit.id == "cups.service")
        .expect("cups is in the fixture");
    assert!(!cups.protected);
}

#[test]
fn the_user_scope_parses_too_and_is_labelled_as_such() {
    let units = parse_unit_files(USER_JSON, Scope::User).expect("the fixture must parse");

    assert!(!units.is_empty());
    assert!(units.iter().all(|unit| unit.scope == Scope::User));
}

#[test]
fn malformed_json_is_an_error_not_an_empty_list() {
    // "no units" and "I could not read the reply" are different answers, and a parse failure
    // that returned an empty list would look like a machine with nothing enabled.
    for broken in ["", "{", "null", "[{\"unit_file\":", "not json at all"] {
        assert!(
            parse_unit_files(broken, Scope::System).is_err(),
            "{broken:?} must be an error"
        );
    }
}

#[test]
fn an_empty_listing_is_an_empty_list_not_an_error() {
    let units = parse_unit_files("[]", Scope::System).expect("an empty array is valid");
    assert!(units.is_empty());
}

#[test]
fn splits_show_output_into_one_block_per_unit() {
    let blocks = parse_show_blocks(SHOW);

    assert_eq!(blocks.len(), 6, "the fixture names six units");
    assert_eq!(
        blocks[0].get("Id").map(String::as_str),
        Some("cups.service")
    );
    assert_eq!(
        blocks[0].get("UnitFileState").map(String::as_str),
        Some("enabled")
    );
}

#[test]
fn an_empty_property_value_is_kept_as_empty_not_dropped() {
    let blocks = parse_show_blocks(SHOW);
    let dbus = blocks
        .iter()
        .find(|block| block.get("Id").map(String::as_str) == Some("dbus.service"))
        .expect("dbus.service is in the fixture");

    // `RequiredBy=` with nothing after it means "nothing requires this", which is an answer.
    assert_eq!(dbus.get("RequiredBy").map(String::as_str), Some(""));
    assert_eq!(
        dbus.get("TriggeredBy").map(String::as_str),
        Some("dbus.socket")
    );
}

#[test]
fn the_alias_in_the_fixture_resolves_to_a_different_id() {
    // This is the fixture that matters. `display-manager.service` was asked for; systemd
    // answered `Id=gdm.service`. A guard comparing only the requested string would let a
    // caller disable the login screen through its alias.
    let blocks = parse_show_blocks(SHOW);
    let ids: Vec<&str> = blocks
        .iter()
        .filter_map(|block| block.get("Id").map(String::as_str))
        .collect();

    assert!(
        ids.contains(&"gdm.service"),
        "display-manager.service must have resolved to gdm.service; got {ids:?}"
    );
    assert!(!ids.contains(&"display-manager.service"));
}

#[test]
fn show_output_survives_blank_lines_crlf_and_a_line_without_a_separator() {
    let text = "Id=a.service\r\nUnitFileState=enabled\r\n\r\nnot a property line\r\nId=b.service\n";
    let blocks = parse_show_blocks(text);

    assert_eq!(blocks.len(), 2);
    assert_eq!(blocks[0].get("Id").map(String::as_str), Some("a.service"));
    assert_eq!(blocks[1].get("Id").map(String::as_str), Some("b.service"));
    assert!(!blocks[1].contains_key("not a property line"));
}

#[test]
fn parses_real_blame_output() {
    let timings: std::collections::BTreeMap<String, u64> = parse_blame(BLAME).into_iter().collect();

    // The line that motivated the whole phase: 56 seconds of every boot, invisible.
    let apt_daily = timings
        .get("apt-daily.service")
        .expect("apt-daily.service is in the fixture");
    assert_eq!(*apt_daily, 56_182);
}

#[test]
fn parses_every_duration_spelling_systemd_uses() {
    let text = "\
          1min 2.345s slow.service\n\
         56.182s medium.service\n\
          412ms quick.service\n\
           899us blink.service\n";

    let timings: std::collections::BTreeMap<String, u64> = parse_blame(text).into_iter().collect();

    assert_eq!(timings["slow.service"], 62_345);
    assert_eq!(timings["medium.service"], 56_182);
    assert_eq!(timings["quick.service"], 412);
    // Sub-millisecond rounds to zero milliseconds, which is honest at this resolution.
    assert_eq!(timings["blink.service"], 0);
}

#[test]
fn an_unreadable_timing_is_skipped_rather_than_reported_as_zero() {
    // A unit reported as taking no time reads as "this one is free". A unit that is absent
    // reads as "we do not know", which is the truth when the line could not be parsed.
    let text = "\
        banana apt-daily.service\n\
        12fortnights slow.service\n\
        4.122s NetworkManager-wait-online.service\n\
        lonely-line-with-no-duration\n";

    let timings = parse_blame(text);

    assert_eq!(timings.len(), 1);
    assert_eq!(
        timings[0],
        ("NetworkManager-wait-online.service".to_string(), 4_122)
    );
}

#[test]
fn blame_never_panics_on_hostile_input() {
    for text in [
        "",
        "\n\n\n",
        "s .service",
        "-5s a.service",
        "NaNs a.service",
    ] {
        let _ = parse_blame(text);
    }
}
