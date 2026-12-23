//! Phase 47 — the protocol additions for Fedora/dnf privileged actions.
//!
//! Covers the five new [`Action`] variants (`UninstallDnfPackage`, `RefreshDnfIndex`,
//! `UpgradeAllDnfPackages`, `UpgradeDnfPackages`, `DeleteDnfCache`) and the new
//! [`validate_rpm_package_selector`] validator. `DeleteDnfCache`'s confinement check
//! (`confine_to_dnf_cache`) is private, so it is exercised only indirectly here through
//! `Action::validate()`; direct filesystem-confinement fixtures live alongside
//! `DeleteAptArchives`'s own equivalent in `tests/phase-34/`.

use cleanux_protocol::{
    parse_request, validate_rpm_package_selector, Action, Request, MAX_PACKAGE_NAME_LEN,
    MAX_UPGRADE_PACKAGES,
};

// ---------------------------------------------------------------------------------------
// validate_rpm_package_selector
// ---------------------------------------------------------------------------------------

#[test]
fn accepts_real_rpm_package_names() {
    for good in [
        "firefox",
        "NetworkManager",
        "python3-pip",
        "gcc-c++",
        "glibc-common",
        "kernel-core",
        "1password",
    ] {
        assert!(
            validate_rpm_package_selector(good).is_ok(),
            "{good} is a real rpm package name and must be accepted: {:?}",
            validate_rpm_package_selector(good)
        );
    }
}

#[test]
fn accepts_uppercase_and_underscore_unlike_dpkg_selectors() {
    // The whole reason this is a separate validator from validate_package_selector: dpkg's
    // charset is lowercase-only, but real rpm names commonly use uppercase and '_'.
    assert!(validate_rpm_package_selector("NetworkManager").is_ok());
    assert!(validate_rpm_package_selector("some_package").is_ok());
    assert!(validate_rpm_package_selector("ABC").is_ok());
}

#[test]
fn refuses_anything_that_could_be_read_as_a_flag() {
    for bad in ["-rf", "--force", "-", "--", "-firefox"] {
        assert!(
            validate_rpm_package_selector(bad).is_err(),
            "CRITICAL: {bad:?} could reach dnf/rpm as an option"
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
            validate_rpm_package_selector(bad).is_err(),
            "{bad:?} must be refused"
        );
    }
}

#[test]
fn refuses_paths_and_traversal() {
    for bad in [
        "../../etc/passwd",
        "/usr/bin/dnf",
        "./firefox",
        "a/b",
        "..",
        ".firefox",
    ] {
        assert!(
            validate_rpm_package_selector(bad).is_err(),
            "{bad:?} must be refused"
        );
    }
}

#[test]
fn never_splits_on_a_colon_unlike_the_apt_selector() {
    // dnf selectors are plain names only — Phase 46 established %{ARCH} is unrecoverable
    // and never part of this app's dnf data model, so there is no name:architecture form.
    assert!(
        validate_rpm_package_selector("firefox:x86_64").is_err(),
        "a colon is not part of an rpm package name in this app's data model"
    );
}

#[test]
fn refuses_empty_and_bounds_the_length() {
    assert!(validate_rpm_package_selector("").is_err());

    let too_long = "a".repeat(MAX_PACKAGE_NAME_LEN + 1);
    assert!(validate_rpm_package_selector(&too_long).is_err());

    let realistic = "a".repeat(40);
    assert!(realistic.len() < MAX_PACKAGE_NAME_LEN);
    assert!(validate_rpm_package_selector(&realistic).is_ok());
}

// ---------------------------------------------------------------------------------------
// Action::UninstallDnfPackage
// ---------------------------------------------------------------------------------------

#[test]
fn uninstall_dnf_package_uses_the_rpm_selector_validator() {
    assert!(Action::UninstallDnfPackage {
        selector: "firefox".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    }
    .validate()
    .is_ok());
    assert!(
        Action::UninstallDnfPackage {
            selector: "-rf".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        }
        .validate()
        .is_err(),
        "CRITICAL: a flag-shaped selector must be refused"
    );
    assert!(Action::UninstallDnfPackage {
        selector: String::new(),
        confirmed_removals: vec!["firefox".to_string()],
    }
    .validate()
    .is_err());
    assert!(
        Action::UninstallDnfPackage {
            selector: "NetworkManager".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        }
        .validate()
        .is_ok(),
        "unlike apt's selector, uppercase must be accepted"
    );
}

// ---------------------------------------------------------------------------------------
// Action::RefreshDnfIndex / Action::UpgradeAllDnfPackages
// ---------------------------------------------------------------------------------------

#[test]
fn fieldless_dnf_actions_always_validate() {
    assert!(Action::RefreshDnfIndex.validate().is_ok());
    assert!(Action::UpgradeAllDnfPackages.validate().is_ok());
}

// ---------------------------------------------------------------------------------------
// Action::UpgradeDnfPackages
// ---------------------------------------------------------------------------------------

#[test]
fn upgrade_dnf_packages_rejects_empty_list() {
    let error = Action::UpgradeDnfPackages { names: vec![] }
        .validate()
        .expect_err("must be refused");
    assert!(error.contains("no packages"), "{error}");
}

#[test]
fn upgrade_dnf_packages_rejects_too_many() {
    let names: Vec<String> = (0..MAX_UPGRADE_PACKAGES + 1)
        .map(|i| format!("pkg{i}"))
        .collect();
    let error = Action::UpgradeDnfPackages { names }
        .validate()
        .expect_err("must be refused");
    assert!(error.contains("too many"), "{error}");
}

#[test]
fn upgrade_dnf_packages_validates_every_name() {
    assert!(Action::UpgradeDnfPackages {
        names: vec!["firefox".to_string(), "NetworkManager".to_string()]
    }
    .validate()
    .is_ok());
    assert!(
        Action::UpgradeDnfPackages {
            names: vec!["firefox".to_string(), "-rf".to_string()]
        }
        .validate()
        .is_err(),
        "CRITICAL: one bad name among good ones must still refuse the whole request"
    );
}

// ---------------------------------------------------------------------------------------
// Action::DeleteDnfCache
// ---------------------------------------------------------------------------------------

#[test]
fn delete_dnf_cache_rejects_empty_list() {
    let error = Action::DeleteDnfCache { paths: vec![] }
        .validate()
        .expect_err("must be refused");
    assert!(error.contains("no paths"), "{error}");
}

#[test]
fn delete_dnf_cache_rejects_a_path_outside_the_dnf_cache_root() {
    let error = Action::DeleteDnfCache {
        paths: vec!["/etc/passwd".into()],
    }
    .validate()
    .expect_err("CRITICAL: a path outside the dnf cache root must be refused");
    assert!(
        error.contains("is not inside") || error.contains("not accessible"),
        "{error}"
    );
}

// ---------------------------------------------------------------------------------------
// name() and JSON round-trips
// ---------------------------------------------------------------------------------------

#[test]
fn the_dnf_action_names_are_stable() {
    assert_eq!(
        Action::UninstallDnfPackage {
            selector: "a".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        }
        .name(),
        "uninstall_dnf_package"
    );
    assert_eq!(Action::RefreshDnfIndex.name(), "refresh_dnf_index");
    assert_eq!(
        Action::UpgradeAllDnfPackages.name(),
        "upgrade_all_dnf_packages"
    );
    assert_eq!(
        Action::UpgradeDnfPackages { names: vec![] }.name(),
        "upgrade_dnf_packages"
    );
    assert_eq!(
        Action::DeleteDnfCache { paths: vec![] }.name(),
        "delete_dnf_cache"
    );
}

#[test]
fn every_new_dnf_action_survives_a_json_round_trip() {
    for action in [
        Action::UninstallDnfPackage {
            selector: "firefox".to_string(),
            confirmed_removals: vec!["firefox".to_string()],
        },
        Action::RefreshDnfIndex,
        Action::UpgradeAllDnfPackages,
        Action::UpgradeDnfPackages {
            names: vec!["firefox".to_string()],
        },
    ] {
        let request = Request::new(action.clone());
        let json = serde_json::to_string(&request).expect("must serialise");
        let parsed = parse_request(&json).expect("must parse back");
        assert_eq!(parsed.action, action);
    }
}

#[test]
fn an_invalid_new_dnf_action_is_rejected_before_dispatch() {
    let request = Request::new(Action::UninstallDnfPackage {
        selector: "-rf".to_string(),
        confirmed_removals: vec!["firefox".to_string()],
    });
    let json = serde_json::to_string(&request).expect("must serialise");
    let error = parse_request(&json).expect_err("must be rejected");
    assert!(error.contains("must start with"), "{error}");
}
