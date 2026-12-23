//! Phase 48 — finding the pacman-installed applications the unified uninstaller offers.
//!
//! Unlike Phase 46's `dnf_installed_apps.rs` (pure string-parsing against captured `rpm -qa`
//! stdout, because there was a subprocess boundary to mock), pacman's local database is read
//! directly with no subprocess involved at all — so these tests build a real temporary
//! directory tree, one subdirectory per fake installed package under a temp `db_dir`, each
//! with hand-written `desc`/`files` file contents, plus a temp `apps_dir` with `.desktop`
//! files, and call `scan_installed_apps_at` directly. The same isolation shape
//! `tests/phase-47/cleanup_scan_dnf_cache.rs` already uses. Never touches the real
//! `/var/lib/pacman` or `/usr/share/applications`.

use std::fs;
use std::path::{Path, PathBuf};

use cleanux_pacman::scan_installed_apps_at;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-phase48-installed-{tag}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("could not create the temporary directory");
    dir
}

fn write_package(db_dir: &Path, name_version: &str, desc_body: &str, files_body: Option<&str>) {
    let pkg_dir = db_dir.join(name_version);
    fs::create_dir_all(&pkg_dir).expect("could not create the fake package directory");
    fs::write(pkg_dir.join("desc"), desc_body).expect("could not write desc");
    if let Some(files_body) = files_body {
        fs::write(pkg_dir.join("files"), files_body).expect("could not write files");
    }
}

fn write_desktop_file(apps_dir: &Path, id: &str, name: &str) {
    fs::create_dir_all(apps_dir).expect("could not create the fake apps directory");
    let contents = format!("[Desktop Entry]\nType=Application\nName={name}\nExec={id}\n");
    fs::write(apps_dir.join(format!("{id}.desktop")), contents)
        .expect("could not write the .desktop file");
}

fn firefox_desc(reason: &str) -> String {
    format!(
        "%NAME%\nfirefox\n\n%VERSION%\n120.0-1\n\n%SIZE%\n523456\n\n%ARCH%\nx86_64\n\n%REASON%\n{reason}\n\n"
    )
}

const FIREFOX_FILES: &str =
    "%FILES%\nusr/bin/firefox\nusr/share/applications/firefox.desktop\nusr/share/pixmaps/firefox.png\n";

#[test]
fn a_package_owning_a_real_desktop_entry_is_listed() {
    let db_dir = temp_dir("normal-db");
    let apps_dir = temp_dir("normal-apps");

    write_package(
        &db_dir,
        "firefox-120.0-1",
        &firefox_desc("0"),
        Some(FIREFOX_FILES),
    );
    write_desktop_file(&apps_dir, "firefox", "Firefox");

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);

    assert_eq!(apps.len(), 1);
    assert_eq!(apps[0].name, "Firefox");
    assert_eq!(apps[0].package_name, "firefox");

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn a_package_with_no_desktop_file_yields_nothing_for_it() {
    let db_dir = temp_dir("no-desktop-db");
    let apps_dir = temp_dir("no-desktop-apps");

    // htop owns no desktop file at all — no %FILES% block naming one.
    let htop_desc =
        "%NAME%\nhtop\n\n%VERSION%\n3.3.0-1\n\n%SIZE%\n500000\n\n%ARCH%\nx86_64\n\n%REASON%\n0\n\n";
    let htop_files = "%FILES%\nusr/bin/htop\n";
    write_package(&db_dir, "htop-3.3.0-1", htop_desc, Some(htop_files));

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);
    assert!(apps.is_empty());

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn only_the_package_that_owns_the_desktop_file_is_listed() {
    let db_dir = temp_dir("two-pkgs-db");
    let apps_dir = temp_dir("two-pkgs-apps");

    write_package(
        &db_dir,
        "firefox-120.0-1",
        &firefox_desc("0"),
        Some(FIREFOX_FILES),
    );
    let htop_desc =
        "%NAME%\nhtop\n\n%VERSION%\n3.3.0-1\n\n%SIZE%\n500000\n\n%ARCH%\nx86_64\n\n%REASON%\n0\n\n";
    write_package(
        &db_dir,
        "htop-3.3.0-1",
        htop_desc,
        Some("%FILES%\nusr/bin/htop\n"),
    );
    write_desktop_file(&apps_dir, "firefox", "Firefox");

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);

    assert_eq!(apps.len(), 1);
    assert_eq!(apps[0].package_name, "firefox");

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn size_bytes_is_parsed_with_no_multiplication_unlike_dpkgs_kib_field() {
    let db_dir = temp_dir("size-db");
    let apps_dir = temp_dir("size-apps");

    write_package(
        &db_dir,
        "firefox-120.0-1",
        &firefox_desc("0"),
        Some(FIREFOX_FILES),
    );
    write_desktop_file(&apps_dir, "firefox", "Firefox");

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);

    assert_eq!(apps[0].size_bytes, 523_456);

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn reason_zero_means_manually_installed() {
    let db_dir = temp_dir("reason-manual-db");
    let apps_dir = temp_dir("reason-manual-apps");

    write_package(
        &db_dir,
        "firefox-120.0-1",
        &firefox_desc("0"),
        Some(FIREFOX_FILES),
    );
    write_desktop_file(&apps_dir, "firefox", "Firefox");

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);

    assert!(apps[0].manually_installed);

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn reason_one_means_installed_as_a_dependency() {
    let db_dir = temp_dir("reason-dep-db");
    let apps_dir = temp_dir("reason-dep-apps");

    write_package(
        &db_dir,
        "firefox-120.0-1",
        &firefox_desc("1"),
        Some(FIREFOX_FILES),
    );
    write_desktop_file(&apps_dir, "firefox", "Firefox");

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);

    assert!(
        !apps[0].manually_installed,
        "pacman's %REASON% is a real signal dnf never had — reason 1 must read as not manual"
    );

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn arch_is_populated_for_real_unlike_dnfs_always_empty_stub() {
    let db_dir = temp_dir("arch-db");
    let apps_dir = temp_dir("arch-apps");

    write_package(
        &db_dir,
        "firefox-120.0-1",
        &firefox_desc("0"),
        Some(FIREFOX_FILES),
    );
    write_desktop_file(&apps_dir, "firefox", "Firefox");

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);

    assert_eq!(
        apps[0].architecture, "x86_64",
        "pacman's desc format carries a real %ARCH% field — a future refactor must not \
         silently regress this back to dnf's permanently-empty stub"
    );

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn permissive_essential_priority_status_defaults_never_exclude_a_pacman_listed_app() {
    // pacman's local db has no essential-package flag at all and no priority levels, and
    // every package under /var/lib/pacman/local is, by construction, fully installed — so
    // these defaults must all read as "removable", the same reasoning cleanux-dnf documents
    // for rpm, for a different underlying reason.
    let db_dir = temp_dir("permissive-db");
    let apps_dir = temp_dir("permissive-apps");

    write_package(
        &db_dir,
        "firefox-120.0-1",
        &firefox_desc("0"),
        Some(FIREFOX_FILES),
    );
    write_desktop_file(&apps_dir, "firefox", "Firefox");

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);

    assert_eq!(
        apps.len(),
        1,
        "CRITICAL: an ordinary pacman package must never be excluded from the uninstaller"
    );

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn a_desc_block_missing_name_is_skipped_rather_than_panicking() {
    let db_dir = temp_dir("malformed-db");
    let apps_dir = temp_dir("malformed-apps");

    // No %NAME% field at all — malformed/incomplete.
    let malformed = "%VERSION%\n1.0-1\n\n%SIZE%\n100\n\n";
    write_package(&db_dir, "malformed-1.0-1", malformed, Some(FIREFOX_FILES));
    write_desktop_file(&apps_dir, "firefox", "Firefox");

    // Must not panic, and must not attribute firefox.desktop to the malformed package.
    let apps = scan_installed_apps_at(&db_dir, &apps_dir);
    assert!(apps.is_empty());

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn an_empty_db_dir_yields_no_apps() {
    let db_dir = temp_dir("empty-db-db");
    let apps_dir = temp_dir("empty-db-apps");
    write_desktop_file(&apps_dir, "firefox", "Firefox");

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);
    assert!(apps.is_empty());

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn an_empty_apps_dir_yields_no_apps() {
    let db_dir = temp_dir("empty-apps-db");
    let apps_dir = temp_dir("empty-apps-apps");
    write_package(
        &db_dir,
        "firefox-120.0-1",
        &firefox_desc("0"),
        Some(FIREFOX_FILES),
    );

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);
    assert!(apps.is_empty());

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn a_files_entry_with_no_matching_real_desktop_file_is_excluded() {
    let db_dir = temp_dir("orphan-db");
    let apps_dir = temp_dir("orphan-apps");

    // firefox's files list a desktop entry, but apps_dir has a real, unrelated .desktop file
    // instead (perhaps the user deleted firefox's by hand) — the mismatch must not be
    // invented into an app, even though both `entries` and `desktop_owners` are non-empty.
    write_package(
        &db_dir,
        "firefox-120.0-1",
        &firefox_desc("0"),
        Some(FIREFOX_FILES),
    );
    write_desktop_file(&apps_dir, "unrelated-app", "Unrelated");

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);
    assert!(apps.is_empty());

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}

#[test]
fn a_package_with_no_files_file_at_all_owns_nothing() {
    let db_dir = temp_dir("no-files-db");
    let apps_dir = temp_dir("no-files-apps");

    write_package(&db_dir, "firefox-120.0-1", &firefox_desc("0"), None);
    write_desktop_file(&apps_dir, "firefox", "Firefox");

    let apps = scan_installed_apps_at(&db_dir, &apps_dir);
    assert!(apps.is_empty());

    fs::remove_dir_all(&db_dir).ok();
    fs::remove_dir_all(&apps_dir).ok();
}
