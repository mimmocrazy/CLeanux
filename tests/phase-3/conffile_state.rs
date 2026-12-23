//! Phase 3 — deciding whether a configuration file still holds only what the package
//! shipped, or something the user wrote.
//!
//! This is the comparison that decides whether purging is harmless housekeeping or the
//! destruction of an edit the user made by hand, so it gets its own file.
//!
//! Every test builds its own tree under the system temp directory and deletes it again:
//! conffile paths in dpkg's database are absolute, so a fixture checked into the repository
//! could not be pointed at. Nothing here reads or writes `/etc`, and nothing reads the
//! machine's real dpkg database.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use cleanux_dpkg::{md5_hex, scan_residual_packages, ConffileState, ResidualPackage};

/// A private directory per test, named so two tests running in parallel cannot collide.
struct TempTree {
    root: PathBuf,
}

impl TempTree {
    fn new(label: &str) -> Self {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let unique = COUNTER.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!(
            "cleanux-phase3-{label}-{}-{unique}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("etc")).expect("could not create the fixture tree");
        std::fs::create_dir_all(root.join("info")).expect("could not create the info directory");
        Self { root }
    }

    fn write_conffile(&self, name: &str, contents: &[u8]) -> PathBuf {
        let path = self.root.join("etc").join(name);
        std::fs::write(&path, contents).expect("could not write the fixture conffile");
        path
    }

    /// Writes a status file describing one residual package with the given conffile lines.
    fn write_status(&self, conffile_lines: &[String]) -> PathBuf {
        let mut text = String::from(
            "Package: fixture-package\n\
             Status: deinstall ok config-files\n\
             Architecture: amd64\n\
             Version: 1.0.0\n\
             Config-Version: 1.0.0\n",
        );
        if !conffile_lines.is_empty() {
            text.push_str("Conffiles:\n");
            for line in conffile_lines {
                text.push_str(line);
                text.push('\n');
            }
        }
        text.push_str("Description: a package built by a test\n");

        let path = self.root.join("status");
        std::fs::write(&path, text).expect("could not write the fixture status file");
        path
    }

    fn scan(&self, conffile_lines: &[String]) -> ResidualPackage {
        let status = self.write_status(conffile_lines);
        let mut packages = scan_residual_packages(&status, &self.root.join("info"));
        assert_eq!(packages.len(), 1, "the fixture package was not found");
        packages.remove(0)
    }
}

impl Drop for TempTree {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

/// The ` /path md5` line dpkg would have written for a file with these contents.
fn recorded_line(path: &Path, contents: &[u8]) -> String {
    format!(" {} {}", path.display(), md5_hex(contents))
}

#[test]
fn a_file_matching_its_recorded_checksum_is_unmodified() {
    let tree = TempTree::new("unmodified");
    let contents = b"# the package's own defaults\nenabled = true\n";
    let path = tree.write_conffile("app.conf", contents);

    let package = tree.scan(&[recorded_line(&path, contents)]);

    assert_eq!(package.conffiles[0].state, ConffileState::Unmodified);
    assert!(!package.has_local_modifications());
}

#[test]
fn a_file_differing_from_its_recorded_checksum_is_locally_modified() {
    // The case that matters most in this whole phase: the user edited this file, and
    // purging deletes their version. Nothing may report it as ordinary leftover clutter.
    let tree = TempTree::new("modified");
    let shipped = b"# the package's own defaults\nenabled = true\n";
    let edited = b"# the package's own defaults\nenabled = false  # I changed this\n";
    let path = tree.write_conffile("app.conf", edited);

    let package = tree.scan(&[recorded_line(&path, shipped)]);

    assert_eq!(package.conffiles[0].state, ConffileState::LocallyModified);
    assert!(
        package.has_local_modifications(),
        "the package did not flag that it holds an edited configuration file"
    );
}

#[test]
fn a_single_changed_byte_is_enough_to_flag_a_file() {
    let tree = TempTree::new("onebyte");
    let shipped = b"timeout = 30\n";
    let edited = b"timeout = 31\n";
    let path = tree.write_conffile("app.conf", edited);

    let package = tree.scan(&[recorded_line(&path, shipped)]);

    assert_eq!(package.conffiles[0].state, ConffileState::LocallyModified);
}

#[test]
fn a_checksum_recorded_in_uppercase_still_matches() {
    // dpkg writes lowercase, but a comparison that depended on the case would silently
    // report every file as edited, which would make the warning meaningless.
    let tree = TempTree::new("uppercase");
    let contents = b"enabled = true\n";
    let path = tree.write_conffile("app.conf", contents);
    let line = format!(" {} {}", path.display(), md5_hex(contents).to_uppercase());

    let package = tree.scan(&[line]);

    assert_eq!(package.conffiles[0].state, ConffileState::Unmodified);
}

#[test]
fn a_file_the_user_already_deleted_is_reported_as_gone() {
    let tree = TempTree::new("deleted");
    let contents = b"enabled = true\n";
    let path = tree.root.join("etc").join("never-created.conf");

    let package = tree.scan(&[recorded_line(&path, contents)]);

    assert_eq!(package.conffiles[0].state, ConffileState::AlreadyDeleted);
    assert_eq!(package.conffiles[0].size_bytes, 0);
}

#[test]
fn an_unreadable_file_is_not_assumed_unmodified() {
    // Guessing "probably unmodified" here would mean showing no warning before deleting a
    // file we could not actually inspect. Its own state is the honest answer.
    let tree = TempTree::new("unreadable");
    let contents = b"secret = 1\n";
    let path = tree.write_conffile("locked.conf", contents);

    // 0o000: readable by root, but the tests never run as root.
    set_mode(&path, 0o000);

    let package = tree.scan(&[recorded_line(&path, contents)]);
    let state = package.conffiles[0].state;

    // Restore before the assertion, so a failure still leaves a removable tree.
    set_mode(&path, 0o644);

    assert_eq!(state, ConffileState::Unreadable);
}

#[test]
fn sizes_are_the_real_sizes_of_the_files_on_disk() {
    let tree = TempTree::new("sizes");
    let small = b"a\n";
    let large = vec![b'x'; 4096];
    let small_path = tree.write_conffile("small.conf", small);
    let large_path = tree.write_conffile("large.conf", &large);

    let package = tree.scan(&[
        recorded_line(&small_path, small),
        recorded_line(&large_path, &large),
    ]);

    assert_eq!(package.conffiles[0].size_bytes, 2);
    assert_eq!(package.conffiles[1].size_bytes, 4096);
}

#[test]
fn bytes_on_disk_skips_files_that_are_gone() {
    // A package whose configuration the user already deleted reclaims nothing. Counting
    // the recorded-but-absent files would promise space that is not there.
    let tree = TempTree::new("ondisk");
    let present = b"still here\n";
    let present_path = tree.write_conffile("present.conf", present);
    let absent_path = tree.root.join("etc").join("absent.conf");

    let package = tree.scan(&[
        recorded_line(&present_path, present),
        recorded_line(&absent_path, b"gone\n"),
    ]);

    assert_eq!(package.bytes_on_disk, present.len() as u64);
}

#[test]
fn a_package_with_no_conffiles_reports_no_configuration_files() {
    // The real shape of most residual kernel packages.
    let tree = TempTree::new("noconffiles");

    let package = tree.scan(&[]);

    assert!(package.conffiles.is_empty());
    assert!(package.is_database_entry_only());
    assert!(!package.has_local_modifications());
}

#[test]
fn a_path_containing_spaces_is_parsed_whole() {
    // Rare, but a path truncated at its first space would name a different file — and this
    // code decides what gets deleted.
    let tree = TempTree::new("spaces");
    let contents = b"enabled = true\n";
    let path = tree.write_conffile("my app.conf", contents);

    let package = tree.scan(&[recorded_line(&path, contents)]);

    assert_eq!(package.conffiles[0].path, path);
    assert_eq!(package.conffiles[0].state, ConffileState::Unmodified);
}

#[test]
fn a_marker_after_the_checksum_does_not_disturb_the_comparison() {
    let tree = TempTree::new("marker");
    let contents = b"enabled = true\n";
    let path = tree.write_conffile("app.conf", contents);
    let line = format!(" {} {} newconffile", path.display(), md5_hex(contents));

    let package = tree.scan(&[line]);

    assert_eq!(package.conffiles[0].path, path);
    assert_eq!(package.conffiles[0].state, ConffileState::Unmodified);
}

fn set_mode(path: &Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    let permissions = std::fs::Permissions::from_mode(mode);
    std::fs::set_permissions(path, permissions).expect("could not change the fixture's mode");
}
