//! Phase 5 — the unit-name validator and the protected list.
//!
//! This validator sits between a caller and `systemctl` running as root. Everything here is
//! a pure function, so these are cheap and there is no excuse for the list being short.

use cleanux_protocol::{is_protected_unit, validate_unit_name, MAX_UNIT_NAME_LEN};

fn refused(unit: &str) -> String {
    validate_unit_name(unit).expect_err(&format!("{unit:?} must be refused"))
}

#[test]
fn accepts_the_shapes_systemd_actually_uses() {
    for unit in [
        "cups.service",
        "apt-daily.timer",
        "getty@tty1.service",
        "user-runtime-dir@1000.service",
        "systemd-fsck@dev-disk-by-uuid.service",
        "dbus-org.freedesktop.resolve1.service",
        "run-docker-netns-default.service",
        "my_unit.service",
        "unit-with-colon:name.service",
    ] {
        assert!(
            validate_unit_name(unit).is_ok(),
            "{unit:?} is a legitimate unit name and must be accepted"
        );
    }
}

#[test]
fn refuses_a_name_that_could_be_read_as_a_flag() {
    assert!(refused("--now.service").contains("must start with"));
    assert!(refused("-f.service").contains("must start with"));
}

#[test]
fn refuses_path_traversal() {
    assert!(refused("../../etc/passwd.service").contains("must start with"));
    // A name that starts legitimately but climbs afterwards.
    assert!(refused("a/../../root.service").contains("not valid in a unit name"));
}

#[test]
fn refuses_a_separator_of_any_kind() {
    for unit in [
        "/usr/lib/systemd/system/cups.service",
        "etc/systemd/cups.service",
        "cups.service\nssh.service",
        "cups.service ssh.service",
        "cups.service;reboot.service",
    ] {
        assert!(
            validate_unit_name(unit).is_err(),
            "{unit:?} must not reach systemctl"
        );
    }
}

#[test]
fn refuses_a_backslash_so_one_unit_has_one_spelling() {
    // systemd escapes awkward characters as \x2d. Allowing it would mean two strings that
    // name the same unit, and the protected-list comparison is a string comparison.
    assert!(refused("dev-disk\\x2dby.service").contains("backslash"));
}

#[test]
fn refuses_unit_types_this_feature_has_no_business_touching() {
    for unit in [
        "home.mount",
        "swapfile.swap",
        "dev-sda1.device",
        "user.slice",
        "session-2.scope",
        "cups.socket",
        "cups.path",
        "multi-user.target",
        "cups",
    ] {
        assert!(
            refused(unit).contains(".service or .timer"),
            "{unit:?} must be refused for its type, with the reason said plainly"
        );
    }
}

#[test]
fn refuses_a_template_with_no_instance() {
    // `systemctl show autovt@.service` fails outright, and enabling it means nothing.
    assert!(refused("autovt@.service").contains("template"));
    assert!(refused("getty@.service").contains("template"));
}

#[test]
fn bounds_the_length() {
    let long = format!("{}.service", "a".repeat(MAX_UNIT_NAME_LEN));
    assert!(refused(&long).contains("too long"));

    assert!(refused("").contains("empty"));
    assert!(refused(".service").contains("must start with"));
}

#[test]
fn refuses_shell_metacharacters_and_command_substitution() {
    for unit in [
        "$(whoami).service",
        "`reboot`.service",
        "cups.service&&reboot.service",
        "cups$IFS.service",
        "cups.service|tee.service",
    ] {
        assert!(
            validate_unit_name(unit).is_err(),
            "{unit:?} must be refused before it can reach a process"
        );
    }
}

#[test]
fn refuses_unicode_lookalikes() {
    // A Cyrillic 'е' is not an ASCII 'e', and the charset is ASCII-only for exactly this
    // reason: two names that look identical must not both be accepted.
    assert!(validate_unit_name("сups.service").is_err());
    assert!(validate_unit_name("cups\u{200b}.service").is_err());
}

#[test]
fn the_protected_list_covers_every_spelling_of_a_protected_unit() {
    for unit in [
        "dbus.service",
        "dbus.socket",
        "DBUS.SERVICE",
        "polkit.service",
        "systemd-journald.service",
        "systemd-logind.service",
        "NetworkManager.service",
        "networkmanager.service",
        "systemd-resolved.service",
        "ssh.service",
        "sshd.service",
        "gdm.service",
        "gdm3.service",
        "display-manager.service",
        "apparmor.service",
        "snapd.service",
        "snapd.socket",
    ] {
        assert!(
            is_protected_unit(unit),
            "{unit:?} must be on the protected list"
        );
    }
}

#[test]
fn a_template_instance_inherits_its_templates_protection() {
    // `getty@tty1.service` is the form that actually exists; protecting only the bare
    // template would protect nothing real.
    assert!(is_protected_unit("getty@tty1.service"));
    assert!(is_protected_unit("serial-getty@ttyS0.service"));
    assert!(is_protected_unit("user@1000.service"));
    assert!(is_protected_unit("user-runtime-dir@1000.service"));
}

#[test]
fn ordinary_units_are_not_protected() {
    // The list is a floor, not a policy. Disabling these is exactly what the feature is for,
    // and a list that swallowed them would make the feature pointless.
    for unit in [
        "cups.service",
        "bluetooth.service",
        "avahi-daemon.service",
        "apt-daily.timer",
        "cups-browsed.service",
        "anacron.service",
        "man-db.timer",
    ] {
        assert!(
            !is_protected_unit(unit),
            "{unit:?} must remain something the user can turn off"
        );
    }
}

#[test]
fn a_name_that_merely_contains_a_protected_name_is_not_protected() {
    // Substring matching would be wrong in the paranoid direction and would quietly remove
    // real capability, so the comparison is on the whole stem.
    assert!(!is_protected_unit("dbus-monitor-helper.service"));
    assert!(!is_protected_unit("my-ssh-tunnel.service"));
    assert!(!is_protected_unit("snapd-cleanup-helper.service"));
}

#[test]
fn a_double_suffixed_unit_still_reduces_to_its_protected_stem() {
    // `validate_unit_name` accepts this (it ends with ".timer"), but a single strip left the
    // stem as "dbus.service" -- one dot-segment short of matching "dbus". The suffix must be
    // peeled until neither ".service" nor ".timer" remains, however many are stacked.
    assert!(is_protected_unit("dbus.service.timer"));
    assert!(is_protected_unit("ssh.service.timer"));
    assert!(is_protected_unit("NetworkManager.SERVICE.TIMER"));
}

#[test]
fn an_unrelated_dotted_name_is_not_protected_by_the_double_suffix_fix() {
    // The peel-while-ambiguous loop must not reach past a real, non-stacked dotted name's
    // single type suffix into unrelated segments.
    assert!(!is_protected_unit("org.foo.Bar.service"));
    assert!(!is_protected_unit("dbus-org.freedesktop.resolve1.service"));
}

#[test]
fn a_protected_unit_is_refused_by_validate_with_the_manual_command_named() {
    // Refusing without saying how to do it anyway would be pretending the operation is
    // impossible rather than declining to offer it.
    let action = cleanux_protocol::Action::SetSystemUnitEnabled {
        unit: "dbus.service".to_string(),
        enabled: false,
    };
    let reason = action.validate().expect_err("dbus must be refused");
    assert!(reason.contains("sudo systemctl disable dbus.service"));
}
