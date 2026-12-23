//! Phase 33 — the protocol additions for the unified application uninstaller.
//!
//! Covers the three new [`Action`] variants (`UninstallAptPackage`, `RemoveSnap`,
//! `UninstallSystemFlatpak`) and the one genuinely new validator, [`validate_flatpak_app_id`].
//! `UninstallAptPackage` and `RemoveSnap` reuse [`validate_package_selector`] and
//! [`validate_snap_name`] verbatim, both already covered by their own phase's tests
//! (phase-3 and phase-4 respectively), so this file does not repeat their charset tables —
//! it only proves the new variants actually call them.

use cleanux_protocol::{
    parse_request, validate_flatpak_app_id, Action, Request, MAX_FLATPAK_APP_ID_LEN,
};

// ---------------------------------------------------------------------------------------
// validate_flatpak_app_id
// ---------------------------------------------------------------------------------------

#[test]
fn accepts_real_flatpak_application_ids() {
    for good in [
        "org.mozilla.firefox",
        "com.obsproject.Studio",
        "org.videolan.VLC",
        "com.valvesoftware.Steam",
        "org.gnome.Calculator",
        "io.github.some_project.App-Name",
    ] {
        assert!(
            validate_flatpak_app_id(good).is_ok(),
            "{good} is a real Flatpak application id and must be accepted: {:?}",
            validate_flatpak_app_id(good)
        );
    }
}

#[test]
fn refuses_an_id_with_no_dot() {
    // Nothing that could not possibly be a reverse-DNS id.
    let error = validate_flatpak_app_id("firefox").expect_err("must be refused");
    assert!(
        error.contains("reverse-DNS") || error.contains("application id"),
        "{error}"
    );
}

#[test]
fn refuses_anything_that_could_be_read_as_a_flag() {
    for bad in ["-rf", "--force", "-", "--", "-org.mozilla.firefox"] {
        assert!(
            validate_flatpak_app_id(bad).is_err(),
            "CRITICAL: {bad:?} could reach flatpak as an option"
        );
    }
}

#[test]
fn refuses_shell_metacharacters_and_separators() {
    for bad in [
        "; rm -rf /",
        "org.mozilla.firefox; rm -rf /",
        "$(whoami)",
        "`reboot`",
        "org.a&b",
        "org.a|b",
        "org.a b",
        "org.a\tb",
        "org.a\nb",
        "org.a\u{0}b",
    ] {
        assert!(
            validate_flatpak_app_id(bad).is_err(),
            "{bad:?} must be refused"
        );
    }
}

#[test]
fn refuses_paths_and_traversal() {
    for bad in [
        "../../etc/passwd",
        "/usr/bin/flatpak",
        "./org.mozilla.firefox",
        "org/mozilla.firefox",
        "org..mozilla.firefox",
        "org.mozilla.firefox.",
        "..",
    ] {
        assert!(
            validate_flatpak_app_id(bad).is_err(),
            "{bad:?} must be refused"
        );
    }
}

#[test]
fn refuses_empty_and_bounds_the_length() {
    assert!(validate_flatpak_app_id("").is_err());

    let too_long = format!("org.{}", "a".repeat(MAX_FLATPAK_APP_ID_LEN));
    assert!(validate_flatpak_app_id(&too_long).is_err());

    // A realistic id well under the cap is fine — the bound exists to keep the field from
    // carrying a payload, not to constrain ordinary reverse-DNS ids.
    let realistic = format!("org.example.{}", "a".repeat(40));
    assert!(realistic.len() < MAX_FLATPAK_APP_ID_LEN);
    assert!(validate_flatpak_app_id(&realistic).is_ok());
}

#[test]
fn unicode_lookalikes_are_refused() {
    for bad in [
        "org.mozillа.firefox", // Cyrillic 'а'
        "org.mozilla\u{200b}.firefox",
        "𝗼rg.mozilla.firefox",
        "org.mozilla.firefox１", // full-width digit
    ] {
        assert!(
            validate_flatpak_app_id(bad).is_err(),
            "{bad:?} must be refused"
        );
    }
}

// ---------------------------------------------------------------------------------------
// Action::UninstallAptPackage
// ---------------------------------------------------------------------------------------

#[test]
fn uninstall_apt_package_reuses_the_package_selector_validator() {
    assert!(Action::UninstallAptPackage {
        selector: "firefox".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    }
    .validate()
    .is_ok());
    assert!(Action::UninstallAptPackage {
        selector: "firefox:amd64".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    }
    .validate()
    .is_ok());
    assert!(
        Action::UninstallAptPackage {
            selector: "-rf".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        }
        .validate()
        .is_err(),
        "CRITICAL: a flag-shaped selector must be refused"
    );
    assert!(Action::UninstallAptPackage {
        selector: String::new(),
        confirmed_removals: vec!["firefox".to_string()],
    }
    .validate()
    .is_err());
}

// ---------------------------------------------------------------------------------------
// Action::RemoveSnap
// ---------------------------------------------------------------------------------------

#[test]
fn remove_snap_reuses_the_snap_name_validator_not_the_revision_selector() {
    // A bare name is exactly what this action wants — unlike RemoveSnapRevisions, which
    // requires a name:revision pair.
    assert!(Action::RemoveSnap {
        name: "firefox".to_string()
    }
    .validate()
    .is_ok());
    assert!(
        Action::RemoveSnap {
            name: "-rf".to_string()
        }
        .validate()
        .is_err(),
        "CRITICAL: a flag-shaped name must be refused"
    );
    assert!(
        Action::RemoveSnap {
            name: "Firefox".to_string()
        }
        .validate()
        .is_err(),
        "snapd names are lowercase only"
    );
    assert!(Action::RemoveSnap {
        name: String::new()
    }
    .validate()
    .is_err());
}

// ---------------------------------------------------------------------------------------
// Action::UninstallSystemFlatpak
// ---------------------------------------------------------------------------------------

#[test]
fn uninstall_system_flatpak_validates_the_app_id() {
    assert!(Action::UninstallSystemFlatpak {
        app_id: "org.mozilla.firefox".to_string()
    }
    .validate()
    .is_ok());
    assert!(
        Action::UninstallSystemFlatpak {
            app_id: "-rf".to_string()
        }
        .validate()
        .is_err(),
        "CRITICAL: a flag-shaped app id must be refused"
    );
    assert!(
        Action::UninstallSystemFlatpak {
            app_id: "firefox".to_string()
        }
        .validate()
        .is_err(),
        "not a reverse-DNS id"
    );
}

// ---------------------------------------------------------------------------------------
// name() and JSON round-trips
// ---------------------------------------------------------------------------------------

#[test]
fn the_action_names_are_stable() {
    // They appear in the audit trail, so changing one silently would break the record.
    assert_eq!(
        Action::UninstallAptPackage {
            selector: "a".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        }
        .name(),
        "uninstall_apt_package"
    );
    assert_eq!(
        Action::RemoveSnap {
            name: "a".to_string()
        }
        .name(),
        "remove_snap"
    );
    assert_eq!(
        Action::UninstallSystemFlatpak {
            app_id: "org.a.b".to_string()
        }
        .name(),
        "uninstall_system_flatpak"
    );
}

#[test]
fn every_new_action_survives_a_json_round_trip() {
    for action in [
        Action::UninstallAptPackage {
            selector: "firefox:amd64".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        },
        Action::RemoveSnap {
            name: "firefox".to_string(),
        },
        Action::UninstallSystemFlatpak {
            app_id: "org.mozilla.firefox".to_string(),
        },
    ] {
        let request = Request::new(action.clone());
        let json = serde_json::to_string(&request).expect("must serialise");
        let parsed = parse_request(&json).expect("must parse back");
        assert_eq!(parsed.action, action);
    }
}

#[test]
fn an_invalid_new_action_is_rejected_before_dispatch() {
    let request = Request::new(Action::RemoveSnap {
        name: "-rf".to_string(),
    });
    let json = serde_json::to_string(&request).expect("must serialise");
    let error = parse_request(&json).expect_err("must be rejected");
    assert!(error.contains("must start with"), "{error}");
}
