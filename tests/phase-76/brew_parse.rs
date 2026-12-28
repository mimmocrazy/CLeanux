//! Phase 76 — reading what Homebrew prints. The fixtures come from a real one.

use cleanux_brew::{
    check_name, parse_cleanup, parse_installed, parse_updates, parse_upgrade_plan, BrewPackage,
    CleanupKind, PackageKind, VersionChange,
};

const INFO: &str = include_str!("brew-fixtures/info.json");
const OUTDATED: &str = include_str!("brew-fixtures/outdated.json");
const CLEANUP: &str = include_str!("brew-fixtures/cleanup.txt");

fn package(name: &str) -> BrewPackage {
    parse_installed(INFO)
        .expect("a real answer is readable")
        .into_iter()
        .find(|package| package.name == name)
        .expect("the package is in the fixture")
}

fn change(name: &str, from: Option<&str>, to: &str, download_bytes: Option<u64>) -> VersionChange {
    VersionChange {
        name: name.to_string(),
        from: from.map(str::to_string),
        to: to.to_string(),
        download_bytes,
    }
}

#[test]
fn installed_formulae_and_casks_are_all_listed() {
    let packages = parse_installed(INFO).expect("readable");
    let names: Vec<(PackageKind, &str)> = packages
        .iter()
        .map(|package| (package.kind, package.name.as_str()))
        .collect();
    assert_eq!(
        names,
        [
            (PackageKind::Formula, "hello"),
            (PackageKind::Formula, "jq"),
            (PackageKind::Formula, "oniguruma"),
            (PackageKind::Formula, "tree"),
            (PackageKind::Cask, "font-fira-code"),
        ]
    );
    assert!(packages.iter().all(|package| package.size_bytes.is_none()));
    assert!(package("jq").description.is_some());
}

#[test]
fn a_dependency_says_so_and_names_what_needs_it() {
    let library = package("oniguruma");
    assert!(!library.on_request);
    assert_eq!(library.needed_by, ["jq"]);

    let tool = package("jq");
    assert!(tool.on_request);
    assert!(tool.needed_by.is_empty());
}

#[test]
fn every_installed_version_is_listed() {
    assert_eq!(package("hello").versions, ["2.0", "2.12.3"]);
    assert_eq!(package("font-fira-code").versions, ["6.1"]);
}

#[test]
fn a_pinned_package_is_marked() {
    assert!(package("tree").pinned);
    assert!(!package("jq").pinned);
}

#[test]
fn a_cask_can_need_a_formula_and_another_cask() {
    let json = r#"{
        "formulae": [{"full_name": "jq", "desc": null, "installed": [{"version": "1"}]}],
        "casks": [
            {"token": "base", "installed": "1", "depends_on": {}},
            {"token": "app", "full_token": "user/tap/app", "installed": "2",
             "depends_on": {"formula": ["jq"], "cask": ["base"]}}
        ]
    }"#;
    let packages = parse_installed(json).expect("readable");
    assert_eq!(packages[0].needed_by, ["user/tap/app"]);
    assert_eq!(packages[1].needed_by, ["user/tap/app"]);
    assert_eq!(packages[2].name, "user/tap/app");
    assert!(packages[2].needed_by.is_empty());
}

#[test]
fn updates_carry_both_versions_and_the_pin() {
    let updates = parse_updates(OUTDATED).expect("readable");
    assert_eq!(updates.len(), 4);
    assert_eq!(updates[0].name, "jq");
    assert_eq!(updates[0].installed_versions, ["1.7.0"]);
    assert_eq!(updates[0].new_version, "1.8.2");
    let pinned: Vec<&str> = updates
        .iter()
        .filter(|update| update.pinned)
        .map(|update| update.name.as_str())
        .collect();
    assert_eq!(pinned, ["tree"]);
    assert_eq!(updates[3].kind, PackageKind::Cask);
}

#[test]
fn an_answer_that_is_not_the_expected_json_is_an_error_and_not_an_empty_list() {
    for text in ["", "{}", "[]", "Warning: something", r#"{"formulae": []}"#] {
        assert!(parse_installed(text).is_err(), "{text:?}");
        assert!(parse_updates(text).is_err(), "{text:?}");
    }
}

#[test]
fn a_real_cleanup_preview_is_read() {
    let items = parse_cleanup(CLEANUP).expect("readable");
    assert_eq!(items.len(), 1);
    assert_eq!(
        items[0].path.to_str(),
        Some("/home/linuxbrew/.linuxbrew/Cellar/hello/2.0")
    );
}

/// These forms are from brew's source, not from a run.
#[test]
fn every_form_of_cleanup_line_is_read() {
    let items = parse_cleanup(
        "Would remove: /b/a (1) b (2 files, 3KB)\n\
         Would remove (broken link): /b/link\n\
         Would remove (empty directory): /b/empty\n\
         Would prune 12 files from: /b/cache\n\
         Would remove vendor/old/\n\
         Warning: Skipping x: most recent version 2 not installed\n\
         ==> This operation would free approximately 3KB of disk space.\n",
    )
    .expect("readable");
    let read: Vec<_> = items
        .iter()
        .map(|item| (item.kind, item.path.to_str().unwrap(), item.files_inside))
        .collect();
    assert_eq!(
        read,
        [
            (CleanupKind::Other, "/b/a (1) b", None),
            (CleanupKind::BrokenLink, "/b/link", None),
            (CleanupKind::EmptyFolder, "/b/empty", None),
            (CleanupKind::Download, "/b/cache", Some(12)),
            (CleanupKind::Other, "vendor/old/", None),
        ]
    );
}

#[test]
fn a_cleanup_step_that_is_not_understood_is_an_error() {
    for line in [
        "==> Would autoremove 2 unneeded formulae:",
        "Would remove: /b/without-a-size",
        "Would prune some files from: /b",
        "Would shred /b",
    ] {
        assert!(parse_cleanup(line).is_err(), "{line:?}");
    }
}

#[test]
fn an_upgrade_plan_holds_dependencies_and_dependents() {
    let jq = change("jq", Some("1.7.0"), "1.8.2", Some(514_200));
    let library = change("oniguruma", Some("6.9.9"), "6.9.10", None);

    let (changes, from_source) =
        parse_upgrade_plan(include_str!("brew-fixtures/upgrade-jq.txt")).expect("readable");
    assert_eq!(changes, [library.clone(), jq.clone()]);
    assert!(from_source.is_empty());

    let (changes, _) =
        parse_upgrade_plan(include_str!("brew-fixtures/upgrade-onig.txt")).expect("readable");
    assert_eq!(changes.len(), 2);
    assert!(changes.contains(&jq));
}

#[test]
fn a_package_the_upgrade_brings_in_has_no_old_version() {
    let (changes, _) = parse_upgrade_plan(include_str!("brew-fixtures/upgrade-new-dependency.txt"))
        .expect("readable");
    assert_eq!(changes[0], change("oniguruma", None, "6.9.10", None));
}

#[test]
fn a_cask_has_no_download_size() {
    let (changes, _) =
        parse_upgrade_plan(include_str!("brew-fixtures/upgrade-cask.txt")).expect("readable");
    assert_eq!(
        changes,
        [change("font-fira-code", Some("6.1"), "6.2", None)]
    );
}

#[test]
fn a_pinned_package_is_not_part_of_the_plan() {
    let (changes, _) =
        parse_upgrade_plan(include_str!("brew-fixtures/upgrade-pinned.txt")).expect("readable");
    assert!(changes.iter().all(|change| change.name != "tree"));
    assert!(!changes.is_empty());
}

/// These forms are from brew's source, not from a run.
#[test]
fn packages_built_from_source_are_named() {
    let (changes, from_source) = parse_upgrade_plan(
        "==> 1 homebrew/core formula that would build from source\n\
         big\n\
         ==> Would upgrade 1 requested outdated package\n\
         big 1 -> 2\n",
    )
    .expect("readable");
    assert_eq!(from_source, ["big"]);
    assert_eq!(changes, [change("big", Some("1"), "2", None)]);
}

#[test]
fn a_plan_that_is_not_understood_is_an_error() {
    for text in [
        "==> Would reinstall 1 package\nx 1\n",
        "==> Would upgrade 1 package\nx 1 -> 2 and more\n",
        "==> Would upgrade 1 package\n--x 1 -> 2\n",
    ] {
        assert!(parse_upgrade_plan(text).is_err(), "{text:?}");
    }
}

#[test]
fn only_package_names_are_accepted() {
    for good in ["jq", "gcc@14", "gtk+3", "x_y-z.1", "user/tap/name", "7zip"] {
        assert!(check_name(good).is_ok(), "{good:?}");
    }
    let long = "a".repeat(201);
    for bad in [
        "",
        "-f",
        "--force",
        "a b",
        "a;b",
        "a\nb",
        "$(x)",
        "/etc/passwd",
        "../x",
        "a/b",
        "a/../b",
        "a/b/c/d",
        "a//b",
        "user/tap/-x",
        "x.rb",
        "x.RB",
        "u/t/x.json",
        "é",
        "~x",
        "https://x",
        &long,
    ] {
        assert!(check_name(bad).is_err(), "{bad:?}");
    }
}
