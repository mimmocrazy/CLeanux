//! Phase 42 (round 2) — per-source diagnostics in `StartupReport`, same convention as
//! `update_source_diagnostics.rs` for `UpdateReport` and `disk_dpkg_honest_failures.rs`.
//!
//! Before this fix, `scan_startup()` called `.unwrap_or_default()` on `scan_autostart()` and
//! `scan_units(Scope::User)`, and propagated `scan_units(Scope::System)?` straight out of the
//! command — a permissions error reading `~/.config/autostart`, or a user manager that is not
//! running, looked exactly like "this machine has nothing here" for the first two, and a
//! failure on the third took the whole call (and the other two sources' results, even though
//! they had already succeeded) down with it. `split_result` — the function these tests
//! exercise — is what now keeps a genuine failure and an empty-but-successful scan
//! distinguishable, and what lets the three sources be assembled independently in
//! `src-tauri/src/startup.rs::scan_startup`. `scan_autostart`/`scan_units` themselves shell out
//! to the real filesystem/`systemctl` and are not something a test can make fail on demand, so
//! — exactly like the Updates crate's own equivalent file — these tests exercise the pure
//! `split_result` mapping and `StartupReport`'s shape directly.

use cleanux_startup::{split_result, AutostartEntry, StartupReport, Unit};

#[test]
fn a_failing_scan_populates_the_error_and_leaves_the_list_empty() {
    let (items, error): (Vec<u32>, Option<String>) = split_result(Err(
        "permission denied reading ~/.config/autostart".to_string(),
    ));

    assert!(items.is_empty(), "a failed scan must never invent entries");
    assert_eq!(
        error.as_deref(),
        Some("permission denied reading ~/.config/autostart")
    );
}

#[test]
fn a_successful_but_empty_scan_leaves_the_error_as_none() {
    let (items, error): (Vec<u32>, Option<String>) = split_result(Ok(Vec::new()));

    assert!(items.is_empty());
    assert_eq!(
        error, None,
        "genuinely nothing configured and 'the scan failed' must stay distinguishable"
    );
}

#[test]
fn a_successful_nonempty_scan_keeps_its_items_and_no_error() {
    let (items, error) = split_result(Ok(vec![1, 2, 3]));

    assert_eq!(items, vec![1, 2, 3]);
    assert_eq!(error, None);
}

fn unit(id: &str) -> Unit {
    Unit {
        id: id.to_string(),
        description: String::new(),
        scope: cleanux_startup::Scope::System,
        state: cleanux_startup::UnitState::Enabled,
        active: false,
        fragment_path: None,
        activation_ms: None,
        triggered_by: Vec::new(),
        required_by: Vec::new(),
        protected: false,
    }
}

/// The exact composition `scan_startup()` performs: each of the three sources is split
/// independently, so one failing never erases another that, on this same call, succeeded.
#[test]
fn one_failing_source_never_erases_another_that_succeeded_on_the_same_scan() {
    let (autostart, autostart_error) = split_result(Err::<Vec<AutostartEntry>, _>(
        "no such directory".to_string(),
    ));
    let (user_units, user_units_error) =
        split_result::<Unit>(Err("the user D-Bus session is not available".to_string()));
    let (system_units, system_units_error) = split_result(Ok(vec![unit("cups.service")]));

    let report = StartupReport {
        autostart,
        autostart_error,
        user_units,
        user_units_error,
        system_units,
        system_units_error,
        desktop: "GNOME".to_string(),
    };

    // The two failed sources report an error and stay empty — never an invented entry.
    assert!(report.autostart.is_empty());
    assert_eq!(report.autostart_error.as_deref(), Some("no such directory"));
    assert!(report.user_units.is_empty());
    assert_eq!(
        report.user_units_error.as_deref(),
        Some("the user D-Bus session is not available")
    );

    // The system-unit scan succeeded on this same call, and it is unaffected by the other two
    // sources failing — this is the property that used to require `?`-propagation through
    // `scan_units(Scope::System)?` to take the whole report down with it.
    assert_eq!(report.system_units.len(), 1);
    assert_eq!(report.system_units[0].id, "cups.service");
    assert_eq!(report.system_units_error, None);
}

/// All three sources succeed but genuinely find nothing: no error field is set anywhere, so the
/// UI has no reason to say anything failed.
#[test]
fn all_sources_succeeding_empty_leaves_every_error_field_none() {
    let (autostart, autostart_error) = split_result(Ok(Vec::<AutostartEntry>::new()));
    let (user_units, user_units_error) = split_result(Ok(Vec::<Unit>::new()));
    let (system_units, system_units_error) = split_result(Ok(Vec::<Unit>::new()));

    let report = StartupReport {
        autostart,
        autostart_error,
        user_units,
        user_units_error,
        system_units,
        system_units_error,
        desktop: String::new(),
    };

    assert!(report.autostart.is_empty());
    assert_eq!(report.autostart_error, None);
    assert!(report.user_units.is_empty());
    assert_eq!(report.user_units_error, None);
    assert!(report.system_units.is_empty());
    assert_eq!(report.system_units_error, None);
}

/// `StartupReport` still serialises the new fields under the names the frontend's
/// `StartupReport` TypeScript interface expects — a rename here would silently desync the two.
#[test]
fn error_fields_serialise_under_their_expected_names() {
    let (autostart, autostart_error) =
        split_result(Err::<Vec<AutostartEntry>, _>("boom".to_string()));

    let report = StartupReport {
        autostart,
        autostart_error,
        user_units: vec![unit("ssh.service")],
        user_units_error: None,
        system_units: Vec::new(),
        system_units_error: None,
        desktop: "GNOME".to_string(),
    };

    let json = serde_json::to_value(&report).expect("StartupReport must serialise");
    assert_eq!(json["autostart_error"], serde_json::json!("boom"));
    assert_eq!(json["user_units_error"], serde_json::Value::Null);
    assert_eq!(json["system_units_error"], serde_json::Value::Null);
}
