//! Phase 63 — an uninstall carries the list the user confirmed, and cache deletions name
//! package files only.

use std::path::Path;

use cleanux_protocol::{
    is_apt_archive_file, is_dnf_cache_file, is_pacman_cache_file, parse_request, Action, Request,
    MAX_CONFIRMED_REMOVALS, MAX_REQUEST_BYTES,
};

fn apt(selector: &str, confirmed: &[&str]) -> Action {
    Action::UninstallAptPackage {
        selector: selector.to_string(),
        confirmed_removals: confirmed.iter().map(|s| (*s).to_string()).collect(),
    }
}

fn dnf(selector: &str, confirmed: &[&str]) -> Action {
    Action::UninstallDnfPackage {
        selector: selector.to_string(),
        confirmed_removals: confirmed.iter().map(|s| (*s).to_string()).collect(),
    }
}

#[test]
fn a_confirmed_list_is_accepted() {
    apt("yelp", &["ubuntu-docs", "yelp", "libfoo:i386"])
        .validate()
        .expect("apt names, with and without architecture");
    dnf("python3", &["python3.x86_64", "NetworkManager-tui.x86_64"])
        .validate()
        .expect("rpm names with their architecture");
}

#[test]
fn an_uninstall_nobody_confirmed_is_refused() {
    for action in [apt("yelp", &[]), dnf("yelp", &[])] {
        let reason = action
            .validate()
            .expect_err("an empty list must be refused");
        assert!(reason.contains("no confirmed removals"), "{reason}");
    }
}

#[test]
fn every_confirmed_name_is_validated() {
    for bad in ["-rf", "../etc", "a b", "$(id)", ""] {
        assert!(apt("yelp", &["yelp", bad]).validate().is_err(), "{bad:?}");
        assert!(
            dnf("yelp", &["yelp.noarch", bad]).validate().is_err(),
            "{bad:?}"
        );
    }
}

#[test]
fn the_confirmed_list_is_bounded_and_fits_in_a_request() {
    // Longer than any real package name, so the cap and the request limit cannot collide.
    let names: Vec<String> = (0..=MAX_CONFIRMED_REMOVALS)
        .map(|i| format!("package-{i:0>100}"))
        .collect();
    let action = |count: usize| Action::UninstallAptPackage {
        selector: "yelp".to_string(),
        confirmed_removals: names[..count].to_vec(),
    };

    action(MAX_CONFIRMED_REMOVALS)
        .validate()
        .expect("the maximum itself is allowed");
    assert!(action(MAX_CONFIRMED_REMOVALS + 1).validate().is_err());

    let json = serde_json::to_string(&Request::new(action(MAX_CONFIRMED_REMOVALS))).unwrap();
    assert!(json.len() < MAX_REQUEST_BYTES, "{} bytes", json.len());
}

/// An app and a helper from different versions must not half-understand each other: a request
/// without the list, or from before it existed, is refused rather than filled in.
#[test]
fn a_request_from_before_the_confirmed_list_is_refused() {
    let current = serde_json::to_value(Request::new(apt("yelp", &["yelp"]))).unwrap();
    parse_request(&current.to_string()).expect("the current shape parses");

    let mut old_version = current.clone();
    old_version["protocol_version"] = 1.into();
    assert!(parse_request(&old_version.to_string()).is_err());

    let without_list = current
        .to_string()
        .replace(r#""confirmed_removals":["yelp"]"#, r#""ignored":0"#);
    assert!(!without_list.contains("confirmed_removals"));
    assert!(parse_request(&without_list).is_err());
}

#[test]
fn only_finished_downloads_count_as_cached_packages() {
    type Case = (
        fn(&Path) -> bool,
        &'static [&'static str],
        &'static [&'static str],
    );
    let cases: [Case; 3] = [
        (
            is_apt_archive_file,
            &["yelp_49_amd64.deb", "x.udeb"],
            &["lock", "partial/yelp_49_amd64.deb", "", "deb"],
        ),
        (
            is_dnf_cache_file,
            &["fedora-1a2b/packages/yelp-49.x86_64.rpm", "a.rpm"],
            &["fedora-1a2b/repodata/repomd.xml", "fedora.solv", "", "rpm"],
        ),
        (
            is_pacman_cache_file,
            &["yelp-49-1-x86_64.pkg.tar.zst", "yelp-49-1-any.pkg.tar.xz"],
            &[
                "yelp-49-1-x86_64.pkg.tar.zst.sig",
                "download-x/a.pkg.tar.zst",
                "",
            ],
        ),
    ];
    for (is_package_file, accepted, refused) in cases {
        for path in accepted {
            assert!(is_package_file(Path::new(path)), "{path:?} is a package");
        }
        for path in refused {
            assert!(!is_package_file(Path::new(path)), "{path:?} is not one");
        }
    }
}

#[test]
fn a_name_confirmed_twice_is_refused() {
    let apt = apt("yelp", &["yelp", "yelp-xsl", "yelp"]);
    assert!(apt.validate().unwrap_err().contains("listed twice"));
    let dnf = dnf("yelp", &["yelp.x86_64", "yelp.x86_64"]);
    assert!(dnf.validate().unwrap_err().contains("listed twice"));
}
