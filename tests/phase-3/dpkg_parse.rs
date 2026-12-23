//! Phase 3 — reading dpkg's status database.
//!
//! Everything here runs against `tests/phase-3/fixtures/dpkg/`, never the machine's real
//! `/var/lib/dpkg`. The fixture is written by hand precisely so the awkward shapes a real
//! database contains — multi-arch twins, descriptions that look like fields, conffile
//! markers, a malformed line — are all present and can be asserted on exactly.
//!
//! The single most important test in this file is
//! [`an_installed_package_is_never_listed`]: purging something the user still uses is the
//! worst outcome this feature could produce.

use std::path::{Path, PathBuf};

use cleanux_dpkg::{scan_residual_packages, ResidualPackage};

fn fixture_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/phase-3/fixtures/dpkg")
}

fn scan() -> Vec<ResidualPackage> {
    scan_residual_packages(&fixture_root().join("status"), &fixture_root().join("info"))
}

fn find<'a>(packages: &'a [ResidualPackage], selector: &str) -> &'a ResidualPackage {
    packages
        .iter()
        .find(|p| p.selector == selector)
        .unwrap_or_else(|| {
            panic!(
                "{selector} was not listed; found: {:?}",
                packages.iter().map(|p| &p.selector).collect::<Vec<_>>()
            )
        })
}

#[test]
fn only_packages_in_config_files_state_are_listed() {
    let packages = scan();
    let selectors: Vec<&str> = packages.iter().map(|p| p.selector.as_str()).collect();

    assert!(selectors.contains(&"keeps-two-configs:amd64"));
    assert!(selectors.contains(&"database-entry-only:amd64"));
    assert!(selectors.contains(&"marked-conffiles:all"));
    assert!(selectors.contains(&"after-a-malformed-line:amd64"));
}

#[test]
fn an_installed_package_is_never_listed() {
    // The guard this whole phase exists around. `still-installed` is `install ok installed`
    // and carries a Conffiles block, so a parser that keyed on "has conffiles" rather than
    // on the status line would offer to purge software the user is still running.
    let packages = scan();

    assert!(
        !packages.iter().any(|p| p.name == "still-installed"),
        "an installed package was offered for purging"
    );
}

#[test]
fn a_half_installed_package_is_not_listed() {
    let packages = scan();
    assert!(!packages.iter().any(|p| p.name == "half-installed-package"));
}

#[test]
fn an_already_purged_package_is_not_listed() {
    // `deinstall ok not-installed` shares its first word with a residual entry. Matching on
    // a prefix instead of the whole three-field state would wrongly list it.
    let packages = scan();
    assert!(!packages
        .iter()
        .any(|p| p.name == "deinstall-but-not-config-files"));
}

#[test]
fn a_stanza_without_an_architecture_is_skipped() {
    // dpkg always records one. Its absence means the entry is malformed, and a package
    // cannot be purged unambiguously without it.
    let packages = scan();
    assert!(!packages
        .iter()
        .any(|p| p.name == "no-architecture-recorded"));
}

#[test]
fn a_malformed_line_does_not_hide_the_entries_after_it() {
    // A database written by other tools will occasionally contain something unparseable.
    // Skipping the line rather than aborting the scan is what keeps the rest visible.
    let packages = scan();
    let found = find(&packages, "after-a-malformed-line:amd64");
    assert_eq!(found.version.as_deref(), Some("5.0.0"));
}

#[test]
fn conffile_paths_and_checksums_are_parsed() {
    let packages = scan();
    let found = find(&packages, "keeps-two-configs:amd64");

    let paths: Vec<&Path> = found.conffiles.iter().map(|c| c.path.as_path()).collect();
    assert_eq!(
        paths,
        vec![
            Path::new("/nonexistent/cleanux-fixture/etc/keeps-two.conf"),
            Path::new("/nonexistent/cleanux-fixture/etc/keeps-two-extra.conf"),
        ]
    );
}

#[test]
fn a_description_that_looks_like_fields_does_not_bleed_into_the_stanza() {
    // The fixture's description contains indented lines reading `Architecture: amd64`,
    // `Status: install ok installed` and a whole fake `Conffiles:` block. A parser that
    // scanned line by line would read them as real fields, mislabel the architecture, and
    // invent a third configuration file that does not exist.
    let packages = scan();
    let found = find(&packages, "keeps-two-configs:amd64");

    assert_eq!(found.architecture, "amd64");
    assert_eq!(
        found.conffiles.len(),
        2,
        "a description line became a conffile"
    );
    assert!(!found
        .conffiles
        .iter()
        .any(|c| c.path.ends_with("not-a-real-conffile.conf")));
}

#[test]
fn the_summary_is_the_first_description_line_only() {
    let packages = scan();
    let found = find(&packages, "database-entry-only:amd64");

    assert_eq!(
        found.summary,
        "a residual package with no Conffiles field at all"
    );
    assert!(
        !found.summary.contains('\n'),
        "the summary swallowed the long description"
    );
}

#[test]
fn conffile_markers_are_tolerated() {
    // `newconffile` and `obsolete` are dpkg's own upgrade bookkeeping. They must not stop
    // the entry being parsed, and they are not reported: they say nothing about whether the
    // file is still on disk or edited, which is all this feature claims to know.
    let packages = scan();
    let found = find(&packages, "marked-conffiles:all");

    let names: Vec<String> = found
        .conffiles
        .iter()
        .map(|c| c.path.file_name().unwrap().to_string_lossy().into_owned())
        .collect();

    assert!(names.contains(&"marked-new.conf".to_string()));
    assert!(names.contains(&"marked-obsolete.conf".to_string()));
    assert!(names.contains(&"marked-plain.conf".to_string()));
}

#[test]
fn a_conffile_line_without_a_checksum_is_dropped() {
    // There is nothing to compare it against, so reporting it would mean inventing a state.
    let packages = scan();
    let found = find(&packages, "marked-conffiles:all");

    assert_eq!(found.conffiles.len(), 3);
}

#[test]
fn multi_arch_twins_are_separate_entries_with_distinct_selectors() {
    // Two stanzas share the name `multiarch-twin`. The bare name is therefore not a unique
    // key, which is exactly why the selector sent to the helper carries the architecture.
    let packages = scan();
    let twins: Vec<&ResidualPackage> = packages
        .iter()
        .filter(|p| p.name == "multiarch-twin")
        .collect();

    assert_eq!(twins.len(), 2);

    let amd64 = find(&packages, "multiarch-twin:amd64");
    let i386 = find(&packages, "multiarch-twin:i386");

    assert_eq!(amd64.conffiles.len(), 1);
    assert!(amd64.conffiles[0].path.ends_with("twin-amd64.conf"));
    assert!(i386.conffiles[0].path.ends_with("twin-i386.conf"));
}

#[test]
fn info_files_are_matched_by_exact_stem() {
    // `keeps-two-configs-extra.list` starts with the same characters as this package's
    // name. Attributing it here would tell the user that purging one package deletes
    // another package's file list.
    let packages = scan();
    let found = find(&packages, "keeps-two-configs:amd64");

    let names: Vec<String> = found
        .info_files
        .iter()
        .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
        .collect();

    assert_eq!(
        names,
        vec![
            "keeps-two-configs.list",
            "keeps-two-configs.md5sums",
            "keeps-two-configs.postrm",
        ]
    );
}

#[test]
fn the_postrm_script_a_purge_would_run_is_reported() {
    // Purging executes this script as root. The UI has to be able to say so, which means
    // the scan has to surface it.
    let packages = scan();
    let found = find(&packages, "database-entry-only:amd64");

    assert!(
        found
            .info_files
            .iter()
            .any(|p| p.ends_with("database-entry-only.postrm")),
        "the maintainer script that a purge runs as root was not reported"
    );
}

#[test]
fn a_qualified_info_file_wins_over_the_unqualified_one() {
    // Only one of two multi-arch twins owns the unqualified files. Giving them to both
    // would double-count the bytes and misattribute the other entry's script.
    let packages = scan();

    let i386 = find(&packages, "multiarch-twin:i386");
    let amd64 = find(&packages, "multiarch-twin:amd64");

    assert_eq!(i386.info_files.len(), 1);
    assert!(i386.info_files[0].ends_with("multiarch-twin:i386.list"));

    assert_eq!(amd64.info_files.len(), 1);
    assert!(amd64.info_files[0].ends_with("multiarch-twin.list"));
}

#[test]
fn bytes_on_disk_counts_only_files_that_exist() {
    // Every conffile in the fixture points under /nonexistent/, so the only real bytes are
    // the info files: 100 + 25 + 50.
    let packages = scan();
    let found = find(&packages, "keeps-two-configs:amd64");

    assert_eq!(found.bytes_on_disk, 175);
}

#[test]
fn a_package_with_nothing_left_on_disk_says_so() {
    // The honest label matters: purging this reclaims no space, and implying otherwise
    // would be the kind of quiet exaggeration this project exists to avoid.
    let packages = scan();
    let found = find(&packages, "after-a-malformed-line:amd64");

    assert_eq!(found.bytes_on_disk, 0);
    assert!(found.is_database_entry_only());
}

#[test]
fn the_config_version_is_preferred_over_the_version() {
    // Config-Version is the version whose configuration is actually still on disk.
    let packages = scan();
    let found = find(&packages, "keeps-two-configs:amd64");

    assert_eq!(found.version.as_deref(), Some("1.2.3-1"));
}

#[test]
fn packages_are_ordered_largest_on_disk_first() {
    let packages = scan();
    let sizes: Vec<u64> = packages.iter().map(|p| p.bytes_on_disk).collect();
    let mut sorted = sizes.clone();
    sorted.sort_by(|a, b| b.cmp(a));

    assert_eq!(sizes, sorted);
}

#[test]
fn a_missing_status_file_yields_nothing_rather_than_panicking() {
    // On a machine that is not Debian-based there is no database at all. An empty list is
    // the honest answer; a crash would not be.
    let packages = scan_residual_packages(
        Path::new("/nonexistent/cleanux-fixture/status"),
        Path::new("/nonexistent/cleanux-fixture/info"),
    );

    assert!(packages.is_empty());
}
