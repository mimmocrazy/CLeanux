//! Phase 33 — finding the apt-installed applications the unified uninstaller offers.
//!
//! Nothing here runs `dpkg`, `dpkg-query`, or `apt-mark`: every parser is fed captured text
//! directly, and `assemble_installed_apps` is fed hand-built [`DesktopEntry`]/[`PackageFacts`]
//! values. `scan_installed_apps` itself (the real subprocess-spawning entry point) is
//! deliberately left untested here, following this codebase's existing convention that an
//! I/O wrapper function is exercised only through its pure parse/assemble counterparts.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use cleanux_dpkg::{
    assemble_installed_apps, parse_dpkg_query_output, parse_dpkg_search_output,
    parse_manually_installed, InstalledApp, PackageFacts,
};
use cleanux_procs::DesktopEntry;

fn entry(id: &str, name: &str) -> DesktopEntry {
    DesktopEntry {
        id: id.to_string(),
        name: name.to_string(),
        icon: Some(format!("{id}-icon")),
        exec_binary: None,
        startup_wm_class: None,
        no_display: false,
    }
}

fn removable_facts(architecture: &str, version: &str, size_bytes: u64) -> PackageFacts {
    PackageFacts {
        version: version.to_string(),
        size_bytes,
        architecture: architecture.to_string(),
        essential: false,
        priority: "optional".to_string(),
        status: "install ok installed".to_string(),
    }
}

fn find<'a>(apps: &'a [InstalledApp], desktop_id: &str) -> &'a InstalledApp {
    apps.iter()
        .find(|app| app.desktop_id == desktop_id)
        .unwrap_or_else(|| panic!("{desktop_id} is missing from the assembled list"))
}

// ---------------------------------------------------------------------------------------
// parse_dpkg_search_output
// ---------------------------------------------------------------------------------------

#[test]
fn finds_one_owner_per_matched_path() {
    let output = "gnome-calculator: /usr/share/applications/org.gnome.Calculator.desktop\n\
                  htop: /usr/share/applications/htop.desktop\n";
    let owners = parse_dpkg_search_output(output);

    assert_eq!(
        owners.get(&PathBuf::from(
            "/usr/share/applications/org.gnome.Calculator.desktop"
        )),
        Some(&"gnome-calculator".to_string())
    );
    assert_eq!(
        owners.get(&PathBuf::from("/usr/share/applications/htop.desktop")),
        Some(&"htop".to_string())
    );
}

#[test]
fn an_unmatched_path_is_simply_absent() {
    // dpkg -S writes this to stderr, but a caller that only sees stdout must not treat a
    // missing key as an error — a hand-installed .desktop file is an expected case.
    let owners = parse_dpkg_search_output("");
    assert!(owners.is_empty());
}

#[test]
fn a_path_with_more_than_one_owner_is_dropped_not_guessed_at() {
    let output = "pkg-a, pkg-b: /usr/share/applications/shared.desktop\n\
                  pkg-c: /usr/share/applications/solo.desktop\n";
    let owners = parse_dpkg_search_output(output);

    assert!(
        !owners.contains_key(&PathBuf::from("/usr/share/applications/shared.desktop")),
        "CRITICAL: a multi-owner path must never be attributed to a guessed package"
    );
    assert_eq!(
        owners.get(&PathBuf::from("/usr/share/applications/solo.desktop")),
        Some(&"pkg-c".to_string())
    );
}

#[test]
fn a_miss_diagnostic_is_not_misread_as_ownership() {
    // "dpkg-query: no path found matching pattern /foo" also splits cleanly on ": " —
    // CRITICAL that this is never read as package "dpkg-query" owning some nonsense path.
    let output = "dpkg-query: no path found matching pattern /nowhere.desktop\n";
    let owners = parse_dpkg_search_output(output);
    assert!(owners.is_empty());
}

#[test]
fn empty_output_finds_nothing() {
    assert!(parse_dpkg_search_output("").is_empty());
}

// ---------------------------------------------------------------------------------------
// parse_dpkg_query_output
// ---------------------------------------------------------------------------------------

#[test]
fn every_field_comes_through() {
    let output =
        "gnome-calculator\t1:50.0-1ubuntu1\t3464\tamd64\tno\toptional\tinstall ok installed\n";
    let facts = parse_dpkg_query_output(output);
    let calc = facts.get("gnome-calculator").expect("must parse");

    assert_eq!(calc.version, "1:50.0-1ubuntu1");
    assert_eq!(calc.architecture, "amd64");
    assert!(!calc.essential);
    assert_eq!(calc.priority, "optional");
    assert_eq!(calc.status, "install ok installed");
}

#[test]
fn installed_size_is_converted_from_kib_to_bytes() {
    let output =
        "gnome-calculator\t1:50.0-1ubuntu1\t3464\tamd64\tno\toptional\tinstall ok installed\n";
    let facts = parse_dpkg_query_output(output);
    assert_eq!(facts["gnome-calculator"].size_bytes, 3464 * 1024);
}

#[test]
fn essential_yes_is_recognised() {
    let output = "bash\t5.3-2ubuntu1\t2020\tamd64\tyes\trequired\tinstall ok installed\n";
    let facts = parse_dpkg_query_output(output);
    assert!(facts["bash"].essential);
}

#[test]
fn a_line_with_missing_fields_is_dropped() {
    let output = "incomplete-line\tonly-two-fields\n\
                  gnome-calculator\t1:50.0-1ubuntu1\t3464\tamd64\tno\toptional\tinstall ok installed\n";
    let facts = parse_dpkg_query_output(output);

    assert!(!facts.contains_key("incomplete-line"));
    assert!(facts.contains_key("gnome-calculator"));
}

#[test]
fn an_unparseable_size_defaults_to_zero_rather_than_dropping_the_row() {
    let output = "weird-pkg\t1.0\tnot-a-number\tamd64\tno\toptional\tinstall ok installed\n";
    let facts = parse_dpkg_query_output(output);
    assert_eq!(facts["weird-pkg"].size_bytes, 0);
}

#[test]
fn empty_query_output_finds_nothing() {
    assert!(parse_dpkg_query_output("").is_empty());
}

// ---------------------------------------------------------------------------------------
// PackageFacts::is_removable
// ---------------------------------------------------------------------------------------

#[test]
fn an_essential_package_is_not_removable() {
    let mut facts = removable_facts("amd64", "1.0", 100);
    facts.essential = true;
    assert!(
        !facts.is_removable(),
        "CRITICAL: an Essential: yes package must never be offered for removal"
    );
}

#[test]
fn a_required_priority_package_is_not_removable() {
    let mut facts = removable_facts("amd64", "1.0", 100);
    facts.priority = "required".to_string();
    assert!(!facts.is_removable());
}

#[test]
fn an_important_priority_package_is_not_removable() {
    let mut facts = removable_facts("amd64", "1.0", 100);
    facts.priority = "important".to_string();
    assert!(!facts.is_removable());
}

#[test]
fn a_package_not_currently_fully_installed_is_not_removable() {
    let mut facts = removable_facts("amd64", "1.0", 100);
    facts.status = "deinstall ok config-files".to_string();
    assert!(!facts.is_removable());
}

#[test]
fn an_ordinary_installed_package_is_removable() {
    assert!(removable_facts("amd64", "1.0", 100).is_removable());
}

// ---------------------------------------------------------------------------------------
// parse_manually_installed
// ---------------------------------------------------------------------------------------

#[test]
fn every_line_becomes_a_name() {
    let names = parse_manually_installed("gnome-calculator\nhtop\nvim\n");
    assert_eq!(
        names,
        HashSet::from([
            "gnome-calculator".to_string(),
            "htop".to_string(),
            "vim".to_string(),
        ])
    );
}

#[test]
fn blank_lines_are_ignored() {
    let names = parse_manually_installed("gnome-calculator\n\n\nhtop\n");
    assert_eq!(names.len(), 2);
}

#[test]
fn empty_manual_output_is_an_empty_set() {
    assert!(parse_manually_installed("").is_empty());
}

// ---------------------------------------------------------------------------------------
// assemble_installed_apps
// ---------------------------------------------------------------------------------------

#[test]
fn a_package_missing_from_facts_entirely_is_excluded() {
    // dpkg -S said this path is owned by "ghost-pkg", but dpkg-query found nothing for it —
    // an inconsistency between the two views, and the safe direction is to drop it.
    let owned = vec![(entry("ghost.desktop", "Ghost"), "ghost-pkg".to_string())];
    let apps = assemble_installed_apps(owned, &HashMap::new(), &HashSet::new());
    assert!(apps.is_empty());
}

#[test]
fn an_essential_packages_app_is_excluded() {
    let owned = vec![(entry("bash-gui", "Bash GUI"), "bash".to_string())];
    let mut facts = HashMap::new();
    let mut bash_facts = removable_facts("amd64", "5.3", 2_000_000);
    bash_facts.essential = true;
    facts.insert("bash".to_string(), bash_facts);

    let apps = assemble_installed_apps(owned, &facts, &HashSet::new());
    assert!(
        apps.is_empty(),
        "CRITICAL: an essential package's app must never be offered for removal"
    );
}

#[test]
fn an_ordinary_app_is_included_with_its_package_facts() {
    let owned = vec![(
        entry("org.gnome.Calculator", "Calculator"),
        "gnome-calculator".to_string(),
    )];
    let mut facts = HashMap::new();
    facts.insert(
        "gnome-calculator".to_string(),
        removable_facts("amd64", "1:50.0-1ubuntu1", 3_547_136),
    );

    let apps = assemble_installed_apps(owned, &facts, &HashSet::new());
    assert_eq!(apps.len(), 1);

    let calc = &apps[0];
    assert_eq!(calc.name, "Calculator");
    assert_eq!(calc.package_name, "gnome-calculator");
    assert_eq!(calc.version, "1:50.0-1ubuntu1");
    assert_eq!(calc.architecture, "amd64");
    assert_eq!(calc.size_bytes, 3_547_136);
    assert_eq!(calc.icon.as_deref(), Some("org.gnome.Calculator-icon"));
    assert!(calc.shares_package_with.is_empty());
}

#[test]
fn two_desktop_files_from_one_package_both_appear_and_reference_each_other() {
    let owned = vec![
        (entry("writer", "Writer"), "libreoffice".to_string()),
        (entry("calc", "Calc"), "libreoffice".to_string()),
        (entry("impress", "Impress"), "libreoffice".to_string()),
    ];
    let mut facts = HashMap::new();
    facts.insert(
        "libreoffice".to_string(),
        removable_facts("amd64", "7.6", 500_000_000),
    );

    let apps = assemble_installed_apps(owned, &facts, &HashSet::new());
    assert_eq!(apps.len(), 3, "every sibling app must survive: {apps:?}");

    let writer = find(&apps, "writer");
    assert_eq!(
        writer.shares_package_with,
        vec!["Calc".to_string(), "Impress".to_string()],
        "must list the OTHER siblings, not itself"
    );
}

#[test]
fn manually_installed_flag_threads_through_from_the_apt_mark_set() {
    let owned = vec![
        (entry("manual-app", "Manual App"), "manual-pkg".to_string()),
        (entry("dep-app", "Dep App"), "dep-pkg".to_string()),
    ];
    let mut facts = HashMap::new();
    facts.insert(
        "manual-pkg".to_string(),
        removable_facts("amd64", "1.0", 100),
    );
    facts.insert("dep-pkg".to_string(), removable_facts("amd64", "1.0", 100));
    let manually_installed = HashSet::from(["manual-pkg".to_string()]);

    let apps = assemble_installed_apps(owned, &facts, &manually_installed);

    assert!(find(&apps, "manual-app").manually_installed);
    assert!(!find(&apps, "dep-app").manually_installed);
}

#[test]
fn results_are_sorted_by_name() {
    let owned = vec![
        (entry("z-app", "Zebra"), "z-pkg".to_string()),
        (entry("a-app", "Apple"), "a-pkg".to_string()),
    ];
    let mut facts = HashMap::new();
    facts.insert("z-pkg".to_string(), removable_facts("amd64", "1.0", 10));
    facts.insert("a-pkg".to_string(), removable_facts("amd64", "1.0", 10));

    let apps = assemble_installed_apps(owned, &facts, &HashSet::new());
    let names: Vec<&str> = apps.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(names, vec!["Apple", "Zebra"]);
}

#[test]
fn an_empty_input_produces_an_empty_list() {
    assert!(assemble_installed_apps(Vec::new(), &HashMap::new(), &HashSet::new()).is_empty());
}
