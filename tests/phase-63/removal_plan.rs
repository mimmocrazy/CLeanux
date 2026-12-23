//! Phase 63 — reading what an uninstall would take along, on the unprivileged side.

use cleanux_updates::parse_apt_simulation;
use cleanux_updates::removal::{base_system_packages, dnf_protected_names, parse_rpm_dependents};

#[test]
fn apt_names_everything_that_goes_with_settings() {
    let simulation = parse_apt_simulation(include_str!("fixtures/apt_remove_control_center.txt"));
    assert!(simulation.install.is_empty());
    assert_eq!(
        simulation.remove,
        [
            "gdm3",
            "ubuntu-session",
            "gnome-shell-ubuntu-extensions",
            "gnome-shell",
            "gnome-control-center",
            "gnome-shell-extension-manager",
        ]
    );
}

#[test]
fn base_system_packages_are_picked_out() {
    let text = "yelp\tno\toptional\nbash\tyes\trequired\nubuntu-minimal\tno\timportant\n\
                libc6:amd64\tyes\toptional\n";
    assert_eq!(
        base_system_packages(text),
        ["bash", "ubuntu-minimal", "libc6"]
    );
}

#[test]
fn rpm_dependents_are_listed_once_with_their_architecture() {
    assert_eq!(
        parse_rpm_dependents(include_str!("fixtures/rpm_erase_test_dnf5.txt")),
        ["python3-pip.noarch", "python-unversioned-command.noarch"]
    );
}

#[test]
fn an_epoch_and_a_dotted_version_do_not_leak_into_the_name() {
    let dependents = parse_rpm_dependents(include_str!("fixtures/rpm_erase_test_epoch.txt"));
    assert!(dependents.contains(&"python3-dateutil.noarch".to_string()));
    assert!(dependents.contains(&"crypto-policies-scripts.noarch".to_string()));
    assert!(dependents.contains(&"python3-rpm.x86_64".to_string()));
    assert_eq!(dependents.len(), 14);
}

#[test]
fn other_rpm_errors_name_no_dependents() {
    assert!(parse_rpm_dependents("error: package nope is not installed\n").is_empty());
}

#[test]
fn the_distribution_s_own_protected_list_is_read() {
    let dir =
        std::env::temp_dir().join(format!("cleanux-phase63-protected-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("gnome-shell.conf"),
        "# desktop\ngnome-shell\n\n  setup  \n",
    )
    .unwrap();
    std::fs::write(dir.join("README"), "not-a-package\n").unwrap();

    let mut names = dnf_protected_names(&dir);
    names.sort();
    std::fs::remove_dir_all(&dir).unwrap();

    assert_eq!(names, ["gnome-shell", "setup"]);
    assert!(dnf_protected_names(&dir).is_empty(), "a missing directory");
}
