//! Phase 67 — an upgrade that brings a new version of a settings file the user has edited.
//!
//! The text is what apt-get printed on Debian 13 with one file edited, one untouched and one
//! deleted; both `.dpkg-dist` files were there afterwards. Ubuntu 24.04 prints the same.

use super::{kept_config_files, upgrade_arguments};

const APT: &str = r#"Preparing to unpack /tmp/2.deb ...
Unpacking cleanux-qa (2) over (1) ...
Setting up cleanux-qa (2) ...

Configuration file '/etc/a.conf'
 ==> Modified (by you or by a script) since installation.
 ==> Package distributor has shipped an updated version.
 ==> Keeping old config file as default.
Installing new version of config file /etc/b.conf ...

Configuration file '/etc/c.conf'
 ==> Deleted (by you or by a script) since installation.
 ==> Package distributor has shipped an updated version.
 ==> Keeping old config file as default.
"#;

#[test]
fn the_new_versions_beside_the_users_files_are_named() {
    assert_eq!(
        kept_config_files(APT),
        ["/etc/a.conf.dpkg-dist", "/etc/c.conf.dpkg-dist"]
    );
}

#[test]
fn a_link_names_the_file_it_points_to() {
    let text = "Configuration file '/etc/a.conf' (actually '/srv/a.conf')\n \
                ==> Keeping old config file as default.\n";
    assert_eq!(kept_config_files(text), ["/srv/a.conf.dpkg-dist"]);
}

#[test]
fn a_file_that_was_replaced_is_not_called_kept() {
    let text = "Configuration file '/etc/a.conf'\n ==> Using new config file as default.\n";
    assert!(kept_config_files(text).is_empty());
}

#[test]
fn every_upgrade_keeps_the_users_files() {
    for names in [None, Some(["curl".to_string()].as_slice())] {
        let arguments = upgrade_arguments(names);
        for choice in ["--force-confdef", "--force-confold"] {
            assert!(arguments.contains(&format!("-oDpkg::Options::={choice}")));
        }
        assert!(!arguments.iter().any(|a| a.contains("confnew")));
    }
}
