//! Phase 49 — the protocol additions for Arch/pacman privileged actions.
//!
//! Covers the four new [`Action`] variants (`UninstallPacmanPackage`, `RefreshPacmanIndex`,
//! `UpgradeAllPacmanPackages`, `DeletePacmanCache`) and the new
//! [`validate_pacman_package_selector`] validator. `DeletePacmanCache`'s confinement check
//! (`confine_to_pacman_cache`) is private, so it is exercised only indirectly here through
//! `Action::validate()`. No `UpgradePacmanPackages { names }` variant exists — see
//! `docs/phases/phase-49.md` for why — so there is nothing here mirroring
//! `phase47_dnf_protocol`'s `MAX_UPGRADE_PACKAGES` tests.

use cleanux_protocol::{
    parse_request, validate_pacman_package_selector, Action, Request, MAX_PACKAGE_NAME_LEN,
};

// ---------------------------------------------------------------------------------------
// validate_pacman_package_selector
// ---------------------------------------------------------------------------------------

#[test]
fn accepts_real_pacman_package_names() {
    for good in [
        "firefox",
        "python-pip",
        "lib32-glibc",
        "linux-zen",
        "gcc-libs",
        "a",
        "1password",
    ] {
        assert!(
            validate_pacman_package_selector(good).is_ok(),
            "{good} is a real pacman package name and must be accepted: {:?}",
            validate_pacman_package_selector(good)
        );
    }
}

#[test]
fn refuses_uppercase_unlike_the_rpm_selector() {
    // The whole reason this is a separate validator from validate_rpm_package_selector:
    // Arch's packaging guidelines restrict names to lowercase letters, digits, and @._+-.
    for bad in ["NetworkManager", "Firefox", "ABC"] {
        assert!(
            validate_pacman_package_selector(bad).is_err(),
            "{bad:?} is not a valid pacman package name (uppercase is never used)"
        );
    }
}

#[test]
fn accepts_the_at_sign_unlike_the_dpkg_selector() {
    // Real pacman package names can carry '@' (e.g. systemd unit-instance-shaped names).
    assert!(validate_pacman_package_selector("foo@bar").is_ok());
}

#[test]
fn refuses_anything_that_could_be_read_as_a_flag() {
    for bad in ["-rf", "--force", "-", "--", "-firefox"] {
        assert!(
            validate_pacman_package_selector(bad).is_err(),
            "CRITICAL: {bad:?} could reach pacman as an option"
        );
    }
}

#[test]
fn refuses_shell_metacharacters_and_separators() {
    for bad in [
        "; rm -rf /",
        "firefox; rm -rf /",
        "$(whoami)",
        "`reboot`",
        "a&b",
        "a|b",
        "a b",
        "a\tb",
        "a\nb",
        "a\u{0}b",
    ] {
        assert!(
            validate_pacman_package_selector(bad).is_err(),
            "{bad:?} must be refused"
        );
    }
}

#[test]
fn refuses_paths_and_traversal() {
    for bad in [
        "../../etc/passwd",
        "/usr/bin/pacman",
        "./firefox",
        "a/b",
        "..",
        ".firefox",
    ] {
        assert!(
            validate_pacman_package_selector(bad).is_err(),
            "{bad:?} must be refused"
        );
    }
}

#[test]
fn never_splits_on_a_colon() {
    assert!(
        validate_pacman_package_selector("firefox:x86_64").is_err(),
        "a colon is not part of a pacman package name in this app's data model"
    );
}

#[test]
fn refuses_empty_and_bounds_the_length() {
    assert!(validate_pacman_package_selector("").is_err());

    let too_long = "a".repeat(MAX_PACKAGE_NAME_LEN + 1);
    assert!(validate_pacman_package_selector(&too_long).is_err());

    let realistic = "a".repeat(40);
    assert!(realistic.len() < MAX_PACKAGE_NAME_LEN);
    assert!(validate_pacman_package_selector(&realistic).is_ok());
}

// ---------------------------------------------------------------------------------------
// Action::UninstallPacmanPackage
// ---------------------------------------------------------------------------------------

#[test]
fn uninstall_pacman_package_uses_the_pacman_selector_validator() {
    assert!(Action::UninstallPacmanPackage {
        selector: "firefox".to_string()
    }
    .validate()
    .is_ok());
    assert!(
        Action::UninstallPacmanPackage {
            selector: "-rf".to_string()
        }
        .validate()
        .is_err(),
        "CRITICAL: a flag-shaped selector must be refused"
    );
    assert!(Action::UninstallPacmanPackage {
        selector: String::new()
    }
    .validate()
    .is_err());
    assert!(
        Action::UninstallPacmanPackage {
            selector: "NetworkManager".to_string()
        }
        .validate()
        .is_err(),
        "unlike the rpm selector, uppercase must be refused"
    );
}

// ---------------------------------------------------------------------------------------
// Action::RefreshPacmanIndex / Action::UpgradeAllPacmanPackages
// ---------------------------------------------------------------------------------------

#[test]
fn fieldless_pacman_actions_always_validate() {
    assert!(Action::RefreshPacmanIndex.validate().is_ok());
    assert!(Action::UpgradeAllPacmanPackages.validate().is_ok());
}

// ---------------------------------------------------------------------------------------
// Action::DeletePacmanCache
// ---------------------------------------------------------------------------------------

#[test]
fn delete_pacman_cache_rejects_empty_list() {
    let error = Action::DeletePacmanCache { paths: vec![] }
        .validate()
        .expect_err("must be refused");
    assert!(error.contains("no paths"), "{error}");
}

#[test]
fn delete_pacman_cache_rejects_a_path_outside_the_pacman_cache_root() {
    let error = Action::DeletePacmanCache {
        paths: vec!["/etc/passwd".into()],
    }
    .validate()
    .expect_err("CRITICAL: a path outside the pacman cache root must be refused");
    assert!(
        error.contains("is not inside") || error.contains("not accessible"),
        "{error}"
    );
}

// ---------------------------------------------------------------------------------------
// name() and JSON round-trips
// ---------------------------------------------------------------------------------------

#[test]
fn the_pacman_action_names_are_stable() {
    assert_eq!(
        Action::UninstallPacmanPackage {
            selector: "a".to_string()
        }
        .name(),
        "uninstall_pacman_package"
    );
    assert_eq!(Action::RefreshPacmanIndex.name(), "refresh_pacman_index");
    assert_eq!(
        Action::UpgradeAllPacmanPackages.name(),
        "upgrade_all_pacman_packages"
    );
    assert_eq!(
        Action::DeletePacmanCache { paths: vec![] }.name(),
        "delete_pacman_cache"
    );
}

#[test]
fn every_new_pacman_action_survives_a_json_round_trip() {
    for action in [
        Action::UninstallPacmanPackage {
            selector: "firefox".to_string(),
        },
        Action::RefreshPacmanIndex,
        Action::UpgradeAllPacmanPackages,
    ] {
        let request = Request::new(action.clone());
        let json = serde_json::to_string(&request).expect("must serialise");
        let parsed = parse_request(&json).expect("must parse back");
        assert_eq!(parsed.action, action);
    }
}

#[test]
fn an_invalid_new_pacman_action_is_rejected_before_dispatch() {
    let request = Request::new(Action::UninstallPacmanPackage {
        selector: "-rf".to_string(),
    });
    let json = serde_json::to_string(&request).expect("must serialise");
    let error = parse_request(&json).expect_err("must be rejected");
    assert!(error.contains("must start with"), "{error}");
}
