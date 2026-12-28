//! Phase 76 — a Homebrew package as a row of Installed, and the one package CLeanux must not
//! touch through Homebrew: itself. Removing or upgrading its cask needs a password, which brew
//! can ask for only in a terminal.

use super::*;
use crate::updates::{is_own_cask, preview_brew_upgrade};
use tauri::async_runtime::block_on;

fn package(kind: PackageKind, name: &str, versions: &[&str]) -> BrewPackage {
    BrewPackage {
        kind,
        name: name.to_string(),
        description: Some("What it is for".to_string()),
        versions: versions
            .iter()
            .map(|version| (*version).to_string())
            .collect(),
        on_request: true,
        pinned: false,
        needed_by: vec!["pnpm".to_string()],
        size_bytes: Some(4_096),
    }
}

#[test]
fn a_formula_keeps_all_it_takes_to_uninstall_it() {
    let app = brew_app(package(
        PackageKind::Formula,
        "node@24",
        &["24.11.1", "24.12.0"],
    ));

    assert_eq!(app.source, AppSource::Brew);
    assert_eq!(
        (app.name.as_str(), app.identifier.as_str()),
        ("node@24", "node@24")
    );
    assert_eq!(
        app.version.as_deref(),
        Some("24.12.0"),
        "the version in use"
    );
    assert_eq!(app.size_bytes, Some(4_096));
    let brew = app.brew.expect("what Homebrew says about it");
    assert_eq!(
        brew.versions,
        ["24.11.1", "24.12.0"],
        "what uninstalling removes"
    );
    assert_eq!(brew.needed_by, ["pnpm"]);
    assert!(!brew.own);
}

#[test]
fn a_package_from_a_tap_reads_by_its_name_and_acts_by_its_full_one() {
    let app = brew_app(package(PackageKind::Formula, "someone/tools/bat", &["1.0"]));
    assert_eq!(app.name, "bat");
    assert_eq!(app.identifier, "someone/tools/bat");
}

#[test]
fn a_formula_and_a_cask_of_one_name_are_two_rows() {
    let formula = brew_app(package(PackageKind::Formula, "docker", &["29"]));
    let cask = brew_app(package(PackageKind::Cask, "docker", &["4"]));
    assert_ne!(formula.id, cask.id);
}

#[test]
fn only_the_cleanux_cask_is_cleanux() {
    assert!(is_own_cask(PackageKind::Cask, "cleanux"));
    assert!(is_own_cask(PackageKind::Cask, "mimmocrazy/tap/cleanux"));
    assert!(!is_own_cask(PackageKind::Formula, "cleanux"));
    assert!(!is_own_cask(PackageKind::Cask, "cleanux-beta"));
}

#[test]
fn cleanux_is_never_uninstalled_or_upgraded_from_here() {
    let name = "mimmocrazy/tap/cleanux".to_string();
    // Refused before brew is even looked for, so this is the same on a machine without it.
    let refused = block_on(uninstall_brew_package(
        PackageKind::Cask,
        name.clone(),
        vec![],
    ));
    assert!(refused
        .unwrap_err()
        .contains("brew uninstall in a terminal"));

    let refused = block_on(preview_brew_upgrade(PackageKind::Cask, vec![name]));
    assert!(refused.unwrap_err().contains("brew upgrade in a terminal"));
}

/// "Nothing installed" and "it would not say" are different answers.
#[test]
fn a_brew_that_fails_is_an_error_and_not_an_empty_list() {
    let broken = Brew::find_in(&["/bin/false".into()]).expect("every Linux has it");
    assert!(brew_apps(&broken).is_err());
}
