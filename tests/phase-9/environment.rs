//! Phase 9 — a container's environment, and what this app refuses to put on screen.
//!
//! `Config.Env` is where a developer machine keeps its database passwords. The tests that matter
//! most here are the negative ones: that a masked value is **absent from the report**, not
//! merely marked, and that the type has no field capable of carrying it. A panel that hides a
//! secret in the UI while shipping it to the webview has moved the secret, not withheld it.
//!
//! Everything runs over byte slices. No daemon, no socket, no container.

use cleanux_docker::environment::{looks_secret, parse_environment, reveal};

fn inspection(env: &[&str]) -> Vec<u8> {
    let entries: Vec<String> = env.iter().map(|entry| format!("{entry:?}")).collect();
    format!(r#"{{"Config":{{"Env":[{}]}}}}"#, entries.join(",")).into_bytes()
}

#[test]
fn an_ordinary_variable_is_shown_in_full() {
    let report = parse_environment(&inspection(&["PATH=/usr/local/bin:/usr/bin"])).expect("parses");

    assert_eq!(report.variables.len(), 1);
    assert_eq!(report.variables[0].key, "PATH");
    assert_eq!(
        report.variables[0].value.as_deref(),
        Some("/usr/local/bin:/usr/bin")
    );
    assert!(!report.variables[0].masked);
    assert_eq!(report.masked, 0);
}

#[test]
fn a_masked_value_is_absent_from_the_report_not_merely_flagged() {
    // The point of the whole module. `value: None` rather than a string of asterisks: a field
    // that sometimes holds the real value is one careless render away from showing it.
    let report = parse_environment(&inspection(&["POSTGRES_PASSWORD=hunter2"])).expect("parses");

    let variable = &report.variables[0];
    assert!(variable.masked);
    assert_eq!(variable.value, None);
    assert_eq!(report.masked, 1);

    // And it is nowhere in the serialised form either — which is what actually crosses to the
    // webview.
    let json = serde_json::to_string(&report).expect("serialises");
    assert!(!json.contains("hunter2"), "{json}");
}

#[test]
fn the_length_of_a_masked_value_is_reported_but_never_a_sample_of_it() {
    // "hidden, 7 characters" is useful — it distinguishes an unset-looking empty value from a
    // real one. A first-three-characters preview would be a meaningful fraction of a short
    // token, so there is no field for one.
    let report = parse_environment(&inspection(&["API_TOKEN=abc123x"])).expect("parses");

    assert_eq!(report.variables[0].value_length, Some(7));
    assert!(report.variables[0].is_revealable());
}

#[test]
fn a_masked_value_that_is_empty_is_not_offered_for_revealing() {
    // Revealing "" reads as a failure. There is nothing behind it to show.
    let report = parse_environment(&inspection(&["SECRET_KEY="])).expect("parses");

    assert!(report.variables[0].masked);
    assert_eq!(report.variables[0].value_length, Some(0));
    assert!(!report.variables[0].is_revealable());
}

#[test]
fn a_multi_byte_value_is_measured_in_characters_a_person_can_count() {
    let report = parse_environment(&inspection(&["DB_PASSWORD=pässwörd"])).expect("parses");

    // Eight characters, ten bytes. The figure is shown to a human, so it is the one they would
    // arrive at by counting.
    assert_eq!(report.variables[0].value_length, Some(8));
}

#[test]
fn the_masking_names_are_matched_however_they_are_written() {
    for key in [
        "PASSWORD",
        "postgres_password",
        "MYSQL_ROOT_PASSWORD_FILE",
        "AWS_SECRET_ACCESS_KEY",
        "GITHUB_TOKEN",
        "STRIPE_APIKEY",
        "API_KEY",
        "JWT_SIGNATURE",
        "PASSWD",
        "SESSION_SALT",
        "PRIVATE_KEY",
        "TLS_CERT",
    ] {
        assert!(looks_secret(key), "{key} should be masked");
    }
}

#[test]
fn ordinary_names_that_merely_look_alarming_are_not_masked() {
    // A list that masked half the environment would push people to reveal everything by reflex,
    // which is worse than masking nothing.
    for key in [
        "PATH",
        "HOME",
        "LANG",
        "KEYBOARD_LAYOUT",
        "MONKEY_PATCH",
        "AUTH_URL",
        "CERT_PATH",
        "NODE_ENV",
        "POSTGRES_USER",
        "POSTGRES_DB",
    ] {
        assert!(!looks_secret(key), "{key} should not be masked");
    }
}

#[test]
fn the_report_says_the_masking_is_a_guess() {
    // The heuristic reads names, and a secret stored under an unusual name is shown in full.
    // Telling somebody their secrets are hidden when the check is a word list would be worse
    // than not hiding anything, so the flag is carried in the data for the UI to state.
    let report = parse_environment(&inspection(&["PATH=/bin"])).expect("parses");

    assert!(report.guessed);
}

#[test]
fn a_value_containing_an_equals_sign_keeps_all_of_it() {
    // Base64 and connection strings both do this constantly. Splitting on the last `=` would
    // silently truncate them.
    let report =
        parse_environment(&inspection(&["DSN=postgres://a:b@host/db?x=1"])).expect("parses");

    assert_eq!(
        report.variables[0].value.as_deref(),
        Some("postgres://a:b@host/db?x=1")
    );
}

#[test]
fn a_container_with_no_environment_is_an_empty_list_not_an_error() {
    let report = parse_environment(br#"{"Config":{}}"#).expect("parses");

    assert!(report.variables.is_empty());
    assert_eq!(report.masked, 0);
}

#[test]
fn a_malformed_entry_is_skipped_rather_than_invented_into_a_variable() {
    let report =
        parse_environment(&inspection(&["NOEQUALS", "=novalue", "GOOD=yes"])).expect("parses");

    assert_eq!(report.variables.len(), 1);
    assert_eq!(report.variables[0].key, "GOOD");
}

#[test]
fn an_inspection_that_is_not_json_is_an_error_not_a_panic() {
    assert!(parse_environment(b"not json at all").is_err());
}

#[test]
fn revealing_returns_the_one_value_asked_for() {
    let json = inspection(&["POSTGRES_PASSWORD=hunter2", "API_TOKEN=abc"]);

    assert_eq!(
        reveal(&json, "POSTGRES_PASSWORD").expect("parses"),
        Some("hunter2".to_string())
    );
}

#[test]
fn revealing_a_variable_that_is_gone_is_none_rather_than_an_empty_string() {
    // The container was recreated between the listing and the click. "" would render as "the
    // value is blank", which is a different and wrong statement.
    let json = inspection(&["PATH=/bin"]);

    assert_eq!(reveal(&json, "POSTGRES_PASSWORD").expect("parses"), None);
}

#[test]
fn revealing_matches_the_whole_name_and_not_a_prefix() {
    let json = inspection(&["TOKEN_NAME=public", "TOKEN=secret"]);

    assert_eq!(
        reveal(&json, "TOKEN").expect("parses"),
        Some("secret".to_string())
    );
}
