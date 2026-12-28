//! Phase 76 — the crate against a real Homebrew, which it changes.
//!
//! Only `smoke-test-brew.sh` runs this, in a container it prepares and throws away.

use std::path::Path;

use cleanux_brew::{Brew, BrewPackage, CleanupKind, CleanupPreview, PackageKind};

fn throwaway_brew() -> Brew {
    assert!(
        std::env::var_os("CLEANUX_BREW_THROWAWAY").is_some() && Path::new("/.dockerenv").exists(),
        "this changes Homebrew: run tests/phase-76/smoke-test-brew.sh instead"
    );
    Brew::find().expect("the container has Homebrew")
}

fn get(brew: &Brew, name: &str) -> Option<BrewPackage> {
    let packages = brew.installed().expect("the list is readable");
    packages.into_iter().find(|package| package.name == name)
}

#[test]
#[ignore = "changes a real Homebrew; see smoke-test-brew.sh"]
fn everything_works_on_a_real_homebrew() {
    let brew = throwaway_brew();
    let formula = PackageKind::Formula;

    // Reading.
    let library = get(&brew, "oniguruma").expect("installed");
    assert_eq!(library.needed_by, ["jq"]);
    assert!(!library.on_request);
    assert!(library.size_bytes.unwrap() > 100_000);
    let hello = get(&brew, "hello").expect("installed");
    assert_eq!(hello.versions.len(), 2);
    let tree = get(&brew, "tree").expect("installed");
    assert!(tree.pinned);
    let updates = brew.updates().expect("the updates are readable");
    let names: Vec<&str> = updates.iter().map(|update| update.name.as_str()).collect();
    assert_eq!(names, ["jq", "oniguruma", "tree", "font-fira-code"]);
    println!("read: ok");

    // Refused, with nothing changed.
    for package in [&library, &tree] {
        let refused = brew.uninstall(formula, &package.name, &package.versions);
        println!("refused: {}", refused.unwrap_err());
        assert!(get(&brew, &package.name).is_some());
    }
    println!(
        "pinned upgrade: {}",
        brew.preview_upgrade(formula, &["tree".to_string()])
            .unwrap_err()
    );

    // Uninstalling takes both versions.
    brew.uninstall(formula, "hello", &hello.versions)
        .expect("hello goes");
    assert_eq!(get(&brew, "hello"), None);
    println!("uninstall: ok");

    // Upgrading takes the dependency along, and leaves the old versions.
    let plan = brew
        .preview_upgrade(formula, &["jq".to_string()])
        .expect("a plan");
    println!("plan: {plan:?}");
    let planned: Vec<&str> = plan.changes.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(planned, ["oniguruma", "jq"]);
    brew.upgrade(&plan).expect("the upgrade works");
    for change in &plan.changes {
        let versions = get(&brew, &change.name).expect("still installed").versions;
        assert!(versions.contains(&change.to), "{versions:?}");
        assert!(versions.contains(change.from.as_ref().unwrap()));
    }
    assert!(brew.upgrade(&plan).is_err(), "it is already done");
    let cask = ["font-fira-code".to_string()];
    let plan = brew
        .preview_upgrade(PackageKind::Cask, &cask)
        .expect("a plan");
    println!("cask plan: {plan:?}");
    brew.upgrade(&plan).expect("the cask upgrades");
    println!("upgrade: ok");

    // Cleaning removes what was shown, also what brew does not mention.
    let shown = brew.preview_cleanup().expect("a preview");
    for item in &shown.items {
        println!("cleanup: {item:?}");
    }
    let of_kind = |kind| shown.items.iter().filter(|i| i.kind == kind).count();
    assert_eq!(of_kind(CleanupKind::OldVersion), 2);
    assert!(shown.items.iter().any(|item| item.path.ends_with("orphan")));
    assert!(brew.clean(&CleanupPreview::default()).is_err());
    let report = brew.clean(&shown).expect("the cleanup runs");
    println!("report: {report:?}");
    assert_eq!(report.problem, None);
    assert!(report.left.is_empty());
    assert_eq!(report.freed_bytes, shown.total_bytes());
    let after = brew.preview_cleanup().expect("a second preview");
    assert!(after.items.is_empty(), "{after:?}");

    // The dependency stays when what needed it goes.
    let jq = get(&brew, "jq").expect("installed");
    brew.uninstall(formula, "jq", &jq.versions)
        .expect("jq goes");
    let library = get(&brew, "oniguruma").expect("it stays");
    assert!(library.needed_by.is_empty());
    brew.uninstall(PackageKind::Cask, "font-fira-code", &["6.2".to_string()])
        .expect("the cask goes");

    brew.refresh().expect("the index is fetched");
    brew.updates().expect("and readable");
    println!("refresh: ok");
}

#[test]
#[ignore = "needs a Homebrew with no index and no network; see smoke-test-brew.sh"]
fn no_index_and_no_network_is_an_error_and_not_an_empty_list() {
    let brew = throwaway_brew();
    let error = brew.updates().unwrap_err();
    assert_eq!(error, "Homebrew could not download what it needs");
    println!("refresh: {}", brew.refresh().unwrap_err());
}
