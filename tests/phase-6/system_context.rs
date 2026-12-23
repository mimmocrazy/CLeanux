//! Phase 6 — what the machine already does about updates without this app.
//!
//! Every path is a parameter, so these tests build a fake `/var/run` and `/etc/apt/apt.conf.d`
//! in a temporary directory. Nothing here reads the real system: the point of the fixture tree
//! is that the "unattended-upgrades is off" case can be tested on a machine where it is on.

use std::fs;
use std::path::PathBuf;

use cleanux_updates::{system_context, unattended_upgrades_enabled, ContextPaths};

/// A throwaway directory tree, removed when the test ends.
struct Tree {
    root: PathBuf,
}

impl Tree {
    fn new(name: &str) -> Self {
        let root =
            std::env::temp_dir().join(format!("cleanux-phase6-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("apt.conf.d")).expect("create fixture tree");
        fs::create_dir_all(root.join("run")).expect("create fixture tree");
        Self { root }
    }

    fn write(&self, relative: &str, contents: &str) -> PathBuf {
        let path = self.root.join(relative);
        fs::write(&path, contents).expect("write fixture");
        path
    }

    fn paths(&self) -> ContextPaths {
        ContextPaths {
            update_stamp: self.root.join("update-success-stamp"),
            periodic_config_dir: self.root.join("apt.conf.d"),
            reboot_required: self.root.join("run/reboot-required"),
            reboot_required_pkgs: self.root.join("run/reboot-required.pkgs"),
        }
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn a_machine_with_no_pending_reboot_says_so_plainly() {
    let tree = Tree::new("no-reboot");

    let context = system_context(&tree.paths());

    assert!(!context.reboot_required);
    assert!(context.reboot_required_by.is_empty());
}

#[test]
fn a_pending_reboot_names_the_packages_that_asked_for_it() {
    // "Restart required" on its own invites the user to ignore it. The package list is what
    // makes it a fact they can act on.
    let tree = Tree::new("reboot");
    tree.write("run/reboot-required", "*** System restart required ***\n");
    tree.write(
        "run/reboot-required.pkgs",
        "linux-image-7.0.0-29-generic\nlibc6\n\ndbus\n",
    );

    let context = system_context(&tree.paths());

    assert!(context.reboot_required);
    assert_eq!(
        context.reboot_required_by,
        vec!["linux-image-7.0.0-29-generic", "libc6", "dbus"]
    );
}

#[test]
fn the_package_list_without_the_marker_file_does_not_claim_a_reboot_is_pending() {
    // The .pkgs file survives a reboot on some systems; the marker is the authority.
    let tree = Tree::new("stale-pkgs");
    tree.write("run/reboot-required.pkgs", "libc6\n");

    let context = system_context(&tree.paths());

    assert!(!context.reboot_required);
}

#[test]
fn the_index_age_is_reported_when_the_stamp_exists() {
    let tree = Tree::new("stamp");
    tree.write("update-success-stamp", "");

    let context = system_context(&tree.paths());

    assert!(context.index_age_seconds.is_some());
    assert!(context.index_age_seconds.unwrap() < 60);
}

#[test]
fn a_missing_stamp_is_an_unknown_age_rather_than_zero() {
    // Zero would read as "refreshed just now", which is the opposite of what a missing stamp
    // means.
    let tree = Tree::new("no-stamp");

    assert_eq!(system_context(&tree.paths()).index_age_seconds, None);
}

#[test]
fn unattended_upgrades_is_detected_when_enabled() {
    let tree = Tree::new("uu-on");
    tree.write(
        "apt.conf.d/20auto-upgrades",
        "APT::Periodic::Update-Package-Lists \"1\";\nAPT::Periodic::Unattended-Upgrade \"1\";\n",
    );

    assert!(unattended_upgrades_enabled(&tree.root.join("apt.conf.d")));
    assert!(system_context(&tree.paths()).unattended_upgrades);
}

#[test]
fn unattended_upgrades_is_reported_off_when_set_to_zero() {
    let tree = Tree::new("uu-off");
    tree.write(
        "apt.conf.d/20auto-upgrades",
        "APT::Periodic::Unattended-Upgrade \"0\";\n",
    );

    assert!(!unattended_upgrades_enabled(&tree.root.join("apt.conf.d")));
}

#[test]
fn a_later_file_overrides_an_earlier_one_as_apt_itself_does() {
    let tree = Tree::new("uu-override");
    tree.write(
        "apt.conf.d/20auto-upgrades",
        "APT::Periodic::Unattended-Upgrade \"1\";\n",
    );
    tree.write(
        "apt.conf.d/99local",
        "APT::Periodic::Unattended-Upgrade \"0\";\n",
    );

    assert!(!unattended_upgrades_enabled(&tree.root.join("apt.conf.d")));
}

#[test]
fn a_commented_out_setting_is_not_read_as_a_setting() {
    let tree = Tree::new("uu-comment");
    tree.write(
        "apt.conf.d/20auto-upgrades",
        "// APT::Periodic::Unattended-Upgrade \"1\";\n",
    );

    assert!(!unattended_upgrades_enabled(&tree.root.join("apt.conf.d")));
}

#[test]
fn a_missing_config_directory_is_reported_as_not_enabled_rather_than_panicking() {
    assert!(!unattended_upgrades_enabled(&PathBuf::from(
        "/nonexistent/apt.conf.d"
    )));
}

#[test]
fn no_configuration_at_all_means_not_enabled() {
    let tree = Tree::new("uu-none");

    assert!(!system_context(&tree.paths()).unattended_upgrades);
}

#[test]
fn an_unreadable_file_does_not_stop_the_others_being_read() {
    let tree = Tree::new("uu-binary");
    tree.write("apt.conf.d/10binary", "\u{0}\u{1}\u{2}");
    tree.write(
        "apt.conf.d/20auto-upgrades",
        "APT::Periodic::Unattended-Upgrade \"1\";\n",
    );

    assert!(unattended_upgrades_enabled(&tree.root.join("apt.conf.d")));
}
