//! Phase 76 — how Homebrew is called, and when a change is refused.
//!
//! A script stands in for brew, in a temporary folder. The real one is never started here.

use std::fs;
use std::path::{Path, PathBuf};

use cleanux_brew::{Brew, CleanupKind, CleanupPreview, PackageKind, UpgradePlan};

const FIXTURES: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../tests/phase-76/brew-fixtures"
);

/// A made-up Homebrew folder, removed at the end.
struct Fake {
    root: PathBuf,
    brew: Brew,
}

impl Fake {
    fn new(test: &str) -> Self {
        let root = std::env::temp_dir().join(format!("cleanux-brew-{}-{test}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for folder in ["bin", "answers", "cache/downloads", "Cellar"] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        let root = root.canonicalize().unwrap();
        let binary = root.join("bin/brew");
        // A link, because a script just written can still be "busy" when it is started.
        std::os::unix::fs::symlink(Path::new(FIXTURES).join("fake-brew"), &binary).unwrap();
        let fake = Self {
            brew: Brew::find_in(&[binary]).expect("the script is there"),
            root,
        };
        fake.answer("info", &fixture("info.json"));
        fake.answer("outdated", &fixture("outdated.json"));
        fake.answer("upgrade", &fixture("upgrade-jq.txt"));
        fake.answer("cleanup", "");
        fake.answer("removes", "");
        fake
    }

    fn answer(&self, name: &str, text: &str) {
        fs::write(self.root.join("answers").join(name), text).unwrap();
    }

    fn file(&self, path: &str, bytes: usize) -> PathBuf {
        let path = self.root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, vec![1; bytes]).unwrap();
        path
    }

    fn calls(&self) -> Vec<String> {
        fs::read_to_string(self.root.join("calls"))
            .unwrap_or_default()
            .lines()
            .map(str::to_string)
            .collect()
    }

    /// Whether brew was asked to change anything.
    fn changed_something(&self) -> bool {
        self.calls().iter().any(|call| {
            call.starts_with("uninstall")
                || call == "cleanup"
                || (call.starts_with("upgrade") && !call.contains("--dry-run"))
        })
    }
}

impl Drop for Fake {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn fixture(name: &str) -> String {
    fs::read_to_string(Path::new(FIXTURES).join(name)).unwrap()
}

fn names(names: &[&str]) -> Vec<String> {
    names.iter().map(ToString::to_string).collect()
}

#[test]
fn no_brew_is_not_an_error() {
    let nowhere = std::env::temp_dir().join("cleanux-no-such-brew/bin/brew");
    assert_eq!(Brew::find_in(&[nowhere]), None);
    assert_eq!(Brew::find_in(&[]), None);
}

#[test]
fn a_relative_path_or_a_folder_is_not_brew() {
    assert_eq!(Brew::find_in(&[PathBuf::from("Cargo.toml")]), None);
    assert_eq!(Brew::find_in(&[std::env::temp_dir()]), None);
}

#[test]
fn the_first_brew_wins_and_the_prefix_follows_from_it() {
    let fake = Fake::new("prefix");
    let second = fake.file("other/bin/brew", 1);
    let first = fake.brew.binary().to_path_buf();
    let brew = Brew::find_in(&[fake.root.join("none"), first, second]).unwrap();
    assert_eq!(brew.prefix(), fake.root);
}

#[test]
fn brew_gets_a_fixed_language_and_none_of_its_side_effects() {
    let fake = Fake::new("environment");
    fake.brew.updates().unwrap();
    let environment = fs::read_to_string(fake.root.join("environment")).unwrap();
    for wanted in [
        "LC_ALL=C",
        "HOMEBREW_NO_AUTO_UPDATE=1",
        "HOMEBREW_NO_ANALYTICS=1",
        "HOMEBREW_NO_ENV_HINTS=1",
        "HOMEBREW_NO_ASK=1",
        "HOMEBREW_NO_INSTALL_CLEANUP=1",
        "HOMEBREW_NO_AUTOREMOVE=1",
        "SUDO_ASKPASS=/bin/false",
    ] {
        assert!(environment.lines().any(|line| line == wanted), "{wanted}");
    }
    let folder = fs::read_to_string(fake.root.join("folder")).unwrap();
    assert_eq!(folder.trim(), "/");
}

#[test]
fn installed_formulae_have_a_size_and_casks_do_not() {
    let fake = Fake::new("sizes");
    fake.file("Cellar/jq/1.7.0/bin/jq", 100_000);
    let packages = fake.brew.installed().unwrap();
    let size = |name: &str| {
        packages
            .iter()
            .find(|package| package.name == name)
            .unwrap()
            .size_bytes
    };
    assert!(size("jq").unwrap() >= 100_000);
    assert_eq!(size("tree"), None, "its folder is not there");
    assert_eq!(size("font-fira-code"), None);
}

#[test]
fn a_failure_is_reported_without_the_warnings_before_it() {
    let fake = Fake::new("failure");
    fake.answer("fails", "outdated");
    let error = fake.brew.updates().unwrap_err();
    assert_eq!(error, "Homebrew failed: Error: it did not work");
}

#[test]
fn a_failed_download_is_said_in_a_few_words() {
    let fake = Fake::new("download");
    fake.answer("complains", "outdated");
    fake.answer(
        "complaint",
        "Error: Failure while executing; `/usr/bin/env /b/shims/shared/curl --disable https://x` \
         exited with 6. Here's the output:\n000\n",
    );
    assert_eq!(
        fake.brew.updates().unwrap_err(),
        "Homebrew could not download what it needs"
    );
}

/// Homebrew 7.0.22 does this with no index and no network.
#[test]
fn an_error_with_an_empty_list_and_exit_code_zero_is_still_an_error() {
    let fake = Fake::new("quiet-failure");
    fake.answer("outdated", r#"{"formulae": [], "casks": []}"#);
    fake.answer("complains", "outdated");
    fake.answer("complaint", "Error: said, and then exit code 0\n");
    assert!(fake.brew.updates().is_err());
}

#[test]
fn refresh_is_brew_update() {
    let fake = Fake::new("refresh");
    fake.brew.refresh().unwrap();
    assert_eq!(fake.calls(), ["update"]);
}

#[test]
fn a_cleanup_preview_has_kinds_and_sizes_and_removes_nothing() {
    let fake = Fake::new("preview");
    let old = fake.file("Cellar/hello/2.0/bin/hello", 50_000);
    let orphan = fake.file("cache/downloads/abc--orphan", 20_000);
    let log = fake.file("cache/Logs/hello/01.log", 10);
    let kept = fake.file("cache/downloads/def--kept", 20_000);
    std::os::unix::fs::symlink(&kept, fake.root.join("cache/kept--1.0")).unwrap();
    fake.answer(
        "cleanup",
        "Would remove: @ROOT@/Cellar/hello/2.0 (1 files, 50KB)\n\
         Would remove: @ROOT@/cache/Logs/hello (1 files, 10B)\n",
    );

    let preview = fake.brew.preview_cleanup().unwrap();
    let kinds: Vec<CleanupKind> = preview.items.iter().map(|item| item.kind).collect();
    assert_eq!(
        kinds,
        [
            CleanupKind::OldVersion,
            CleanupKind::Log,
            CleanupKind::Download
        ]
    );
    assert_eq!(preview.items[2].path, orphan, "brew does not mention it");
    assert!(preview.total_bytes() >= 70_000);
    assert!(old.exists() && log.exists() && orphan.exists());
    assert!(!fake.changed_something());
}

#[test]
fn a_cleanup_reports_what_is_gone_and_what_is_left() {
    let fake = Fake::new("clean");
    fake.file("Cellar/a/1/file", 40_000);
    let left = fake.file("Cellar/b/1/file", 40_000);
    fake.answer(
        "cleanup",
        "Would remove: @ROOT@/Cellar/a/1 (1 files, 40KB)\n\
         Would remove: @ROOT@/Cellar/b/1 (1 files, 40KB)\n",
    );
    fake.answer("removes", "Cellar/a/1\n");

    let shown = fake.brew.preview_cleanup().unwrap();
    let report = fake.brew.clean(&shown).unwrap();
    assert_eq!(report.freed_bytes, shown.items[0].size_bytes.unwrap());
    assert_eq!(report.left, [left.parent().unwrap()]);
    assert_eq!(report.problem, None);
}

#[test]
fn a_cleanup_that_grew_since_it_was_shown_is_refused() {
    let fake = Fake::new("grew");
    fake.file("Cellar/a/1/file", 10);
    fake.answer(
        "cleanup",
        "Would remove: @ROOT@/Cellar/a/1 (1 files, 10B)\n",
    );
    let shown = fake.brew.preview_cleanup().unwrap();

    fake.file("cache/downloads/abc--new", 10);
    assert!(fake.brew.clean(&shown).is_err());
    assert!(fake.brew.clean(&CleanupPreview::default()).is_err());
    assert!(!fake.changed_something());
}

#[test]
fn a_cleanup_with_nothing_left_to_do_does_not_run() {
    let fake = Fake::new("nothing");
    let report = fake.brew.clean(&CleanupPreview::default()).unwrap();
    assert_eq!(report.freed_bytes, 0);
    assert!(!fake.changed_something());
}

#[test]
fn an_upgrade_names_its_packages_after_the_options() {
    let fake = Fake::new("upgrade");
    let plan = fake
        .brew
        .preview_upgrade(PackageKind::Formula, &names(&["jq"]))
        .unwrap();
    assert_eq!(plan.changes.len(), 2);
    assert!(!fake.changed_something());

    fake.brew.upgrade(&plan).unwrap();
    assert_eq!(
        fake.calls().last().unwrap(),
        "upgrade --formula -- jq",
        "after a second preview"
    );
}

#[test]
fn an_upgrade_that_would_change_more_than_was_shown_is_refused() {
    let fake = Fake::new("upgrade-grew");
    let plan = fake
        .brew
        .preview_upgrade(PackageKind::Formula, &names(&["jq"]))
        .unwrap();
    for text in [
        "==> Would upgrade 1 requested outdated package\njq 1.7.0 -> 1.9\n",
        "==> Would install 1 dependency:\nnew 1.0\n",
        "==> 1 homebrew/core formula that would build from source\njq\n\
         ==> Would upgrade 1 requested outdated package\njq 1.7.0 -> 1.8.2\n",
        "",
    ] {
        fake.answer("upgrade", text);
        assert!(fake.brew.upgrade(&plan).is_err(), "{text:?}");
    }
    assert!(!fake.changed_something());
}

#[test]
fn an_upgrade_of_nothing_or_of_an_option_never_starts_brew() {
    let fake = Fake::new("upgrade-names");
    for requested in [names(&[]), names(&["jq", "--force"])] {
        assert!(fake
            .brew
            .preview_upgrade(PackageKind::Formula, &requested)
            .is_err());
        let plan = UpgradePlan {
            kind: PackageKind::Formula,
            requested,
            changes: Vec::new(),
            from_source: Vec::new(),
        };
        assert!(fake.brew.upgrade(&plan).is_err());
    }
    assert!(fake.calls().is_empty());
}

#[test]
fn an_uninstall_removes_every_version_that_was_shown() {
    let fake = Fake::new("uninstall");
    let brew = &fake.brew;
    brew.uninstall(PackageKind::Formula, "jq", &names(&["1.7.0"]))
        .unwrap();
    assert_eq!(fake.calls().last().unwrap(), "uninstall --formula -- jq");

    brew.uninstall(PackageKind::Formula, "hello", &names(&["2.0", "2.12.3"]))
        .unwrap();
    assert_eq!(
        fake.calls().last().unwrap(),
        "uninstall --formula --force -- hello"
    );

    brew.uninstall(PackageKind::Cask, "font-fira-code", &names(&["6.1"]))
        .unwrap();
    assert_eq!(
        fake.calls().last().unwrap(),
        "uninstall --cask -- font-fira-code"
    );
}

#[test]
fn an_uninstall_is_refused_when_it_should_be() {
    let fake = Fake::new("uninstall-refused");
    for (kind, name, versions, reason) in [
        (PackageKind::Formula, "oniguruma", "6.9.9", "needed by jq"),
        (PackageKind::Formula, "tree", "2.0.0", "pinned"),
        (PackageKind::Formula, "hello", "2.0", "changed"),
        (PackageKind::Formula, "absent", "1", "not installed"),
        (PackageKind::Cask, "jq", "1.7.0", "not installed"),
        (
            PackageKind::Formula,
            "--force",
            "1",
            "not a Homebrew package",
        ),
    ] {
        let error = fake
            .brew
            .uninstall(kind, name, &names(&[versions]))
            .unwrap_err();
        assert!(error.contains(reason), "{name}: {error}");
    }
    assert!(!fake.changed_something());
}
