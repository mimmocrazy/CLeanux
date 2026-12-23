//! Phase 6 — the pure functions the helper decides with, before it runs anything as root.
//!
//! These live inside the helper binary, so they are reached the way Phases 4 and 5 reach
//! theirs: an `#[path]` module inside `main.rs`. Nothing here runs apt. The simulation text
//! arrives as a captured fixture, which is the point — the removal guard has to be testable
//! without a machine that has something to remove.
//!
//! The helper parses apt's simulation *again*, in this binary, from the argv this binary is
//! about to execute. The app's own parser in `cleanux-updates` is a separate copy on purpose:
//! the root process does not take the unprivileged side's word for what apt said.

use super::{
    installed_packages, kept_config_files, parse_failed_sources, removal_refusal,
    simulated_installs, simulated_removals, upgrade_arguments,
};

const WITH_REMOVALS: &str = include_str!("fixtures/apt-simulate-with-removals.txt");
const WITH_PURGE: &str = include_str!("fixtures/apt-simulate-with-purge.txt");
const PHASED: &str = include_str!("fixtures/apt-simulate-upgrade.txt");
const ONLY_UPGRADE: &str = include_str!("fixtures/apt-simulate-only-upgrade.txt");

#[test]
fn the_removal_guard_sees_every_package_apt_would_remove() {
    let removals = simulated_removals(WITH_REMOVALS);

    assert_eq!(removals, vec!["libfoo1", "obsolete-transitional"]);
}

#[test]
fn a_simulation_that_removes_nothing_produces_no_removals() {
    assert!(simulated_removals(PHASED).is_empty());
    assert!(simulated_removals(ONLY_UPGRADE).is_empty());
}

#[test]
fn the_version_in_brackets_is_not_mistaken_for_a_package_name() {
    assert_eq!(
        simulated_removals("Remv libfoo1 [1.9-3]\n"),
        vec!["libfoo1"]
    );
}

#[test]
fn a_package_name_appearing_in_prose_does_not_trigger_the_guard() {
    // The human-readable block above the machine lines lists the same packages under "The
    // following packages will be REMOVED:". Only the Remv lines are authoritative; matching
    // the prose would make the guard fire on wording apt is free to change.
    let prose = "The following packages will be REMOVED:\n  libfoo1 obsolete-transitional\n\
                 2 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n";

    assert!(simulated_removals(prose).is_empty());
}

#[test]
fn a_purge_trips_the_guard_exactly_as_a_removal_does() {
    // `Purg` is the worse of apt's two ways of taking software away: the package goes, and so
    // does its configuration. A guard that matched only `Remv ` let the worse case through the
    // one check written to stop software disappearing behind an update button.
    let removals = simulated_removals(WITH_PURGE);

    assert_eq!(removals, vec!["legacy-daemon", "obsolete-transitional"]);
}

#[test]
fn a_purge_line_contributes_the_package_name_and_not_its_version() {
    assert_eq!(
        simulated_removals("Purg legacy-daemon [3.1-2]\n"),
        vec!["legacy-daemon"]
    );
}

#[test]
fn the_refusal_names_purges_as_well_as_removals() {
    // The wording has to cover both, because "remove" understates what a purge does to someone
    // deciding whether they mind.
    let message = removal_refusal(&simulated_removals(WITH_PURGE));

    assert!(message.contains("legacy-daemon"), "{message}");
    assert!(message.contains("PURGE"), "{message}");
}

#[test]
fn the_installs_are_read_from_aptes_own_inst_lines() {
    let installs = simulated_installs(ONLY_UPGRADE);

    // Including the dependency the user never named: naming one package pulled in another.
    assert!(installs.contains(&"software-properties-common".to_string()));
    assert!(installs.contains(&"python3-software-properties".to_string()));
}

#[test]
fn a_simulation_that_installs_nothing_is_an_empty_list() {
    // This is the real state of the development machine: two upgradable packages, both
    // deferred by phasing, and an "upgrade everything" that would install none of them.
    assert!(simulated_installs(PHASED).is_empty());
}

#[test]
fn garbled_or_empty_output_yields_no_installs_and_no_removals_rather_than_panicking() {
    for text in [
        "",
        "\n\n",
        "Remv",
        "Inst",
        "Purg",
        "Remv \n",
        "Purg \n",
        "\u{0}\u{1}",
        "Instant coffee",
        // "Purgatory" is not "Purg ", for the same reason "Instant" is not "Inst ".
        "Purgatory station",
    ] {
        assert!(
            simulated_removals(text).is_empty(),
            "removals from {text:?}"
        );
        let installs = simulated_installs(text);
        assert!(
            installs.iter().all(|name| name != "coffee"),
            "\"Instant\" is not \"Inst \""
        );
    }
}

#[test]
fn the_argv_for_upgrade_everything_is_exactly_one_subcommand() {
    assert_eq!(upgrade_arguments(None), vec!["-y", "upgrade"]);
}

#[test]
fn the_argv_for_a_selection_upgrades_only_and_never_installs_something_new() {
    let arguments = upgrade_arguments(Some(&["curl".to_string(), "vim".to_string()]));

    assert_eq!(
        arguments,
        vec!["-y", "install", "--only-upgrade", "--", "curl", "vim"]
    );
}

#[test]
fn a_double_dash_separates_names_from_options() {
    // A name can never be read as a flag, whatever it is spelled like, on top of the charset
    // validation it already passed.
    let arguments = upgrade_arguments(Some(&["curl".to_string()]));
    let separator = arguments.iter().position(|a| a == "--").expect("--");

    assert!(arguments[separator + 1..].contains(&"curl".to_string()));
}

#[test]
fn every_option_comes_before_the_barrier_that_would_turn_it_into_a_package_name() {
    // The regression this exists for: `-y` was appended after `--`, so apt-get read it as a
    // package name and the upgrade failed. Found by the Phase 6 smoke test, not by a test,
    // because the flag was added at the call site where no test could see it.
    let arguments = upgrade_arguments(Some(&["curl".to_string()]));
    let separator = arguments
        .iter()
        .position(|a| a == "--")
        .expect("the barrier");

    for (index, argument) in arguments.iter().enumerate() {
        if argument == "--" {
            continue;
        }
        if argument.starts_with('-') {
            assert!(
                index < separator,
                "{argument} sits after the barrier, where apt-get reads it as a package name: \
                 {arguments:?}"
            );
        }
    }
}

#[test]
fn the_function_returns_the_whole_argv_so_nothing_is_added_after_it() {
    // What makes the assertions in this file mean something: `upgrade_arguments` is the entire
    // command line apt-get receives, and the simulation runs the same list with `-s` in front.
    // If a flag is ever added at the call site again, this is the assumption it breaks.
    for arguments in [
        upgrade_arguments(None),
        upgrade_arguments(Some(&["curl".to_string()])),
    ] {
        assert!(
            arguments.contains(&"-y".to_string()),
            "the assume-yes flag must come from here, not from the caller: {arguments:?}"
        );
        assert!(
            arguments.iter().any(|a| a == "upgrade" || a == "install"),
            "the subcommand must come from here too: {arguments:?}"
        );
    }
}

#[test]
fn the_forbidden_subcommands_and_flags_never_appear_in_any_argv() {
    // They are absent by construction — the argv is constants plus validated names — and this
    // test is what notices if somebody later makes it configurable.
    let forbidden = [
        "dist-upgrade",
        "full-upgrade",
        "autoremove",
        "--allow-remove-essential",
        "--allow-downgrades",
        "--force-yes",
        "-o",
        "APT::Get::Always-Include-Phased-Updates",
    ];

    let mut every_argv = vec![upgrade_arguments(None)];
    every_argv.push(upgrade_arguments(Some(&[
        "curl".to_string(),
        "linux-generic".to_string(),
    ])));

    for arguments in every_argv {
        for flag in forbidden {
            assert!(
                !arguments.iter().any(|a| a == flag),
                "{flag} must not be reachable, found in {arguments:?}"
            );
        }
    }
}

#[test]
fn the_refusal_names_every_package_and_the_command_that_would_do_it_properly() {
    let message = removal_refusal(&["libfoo1".to_string(), "obsolete-transitional".to_string()]);

    assert!(message.contains("libfoo1"));
    assert!(message.contains("obsolete-transitional"));
    assert!(message.contains("sudo apt full-upgrade"));
    // A count on its own ("2 packages would be removed") is what this phase exists to avoid.
    assert!(message.contains('2'));
}

#[test]
fn the_upgraded_list_comes_from_dpkgs_output_not_from_the_request() {
    let stdout = "Preparing to unpack .../curl_8.5.0-2_amd64.deb ...\n\
                  Unpacking curl (8.5.0-2) over (8.5.0-1) ...\n\
                  Setting up curl (8.5.0-2) ...\n\
                  Setting up libcurl4 (8.5.0-2) ...\n";

    let upgraded = installed_packages(stdout);

    // libcurl4 was never named by anyone; it came along, and saying so is the honest report.
    assert_eq!(upgraded, vec!["curl", "libcurl4"]);
}

#[test]
fn a_package_named_in_both_unpacking_and_setting_up_is_reported_once() {
    let stdout = "Unpacking curl (8.5.0-2) ...\nSetting up curl (8.5.0-2) ...\n";

    assert_eq!(installed_packages(stdout), vec!["curl"]);
}

#[test]
fn kept_config_files_are_extracted_so_the_user_learns_their_edit_survived() {
    let stdout = "Configuration file '/etc/ssh/sshd_config'\n \
                  ==> Modified (by you or by a script) since installation.\n \
                  ==> Package distributor has shipped an updated version.\n   \
                  Keeping the old file, new version at /etc/ssh/sshd_config.dpkg-dist\n";

    assert_eq!(
        kept_config_files(stdout),
        vec!["/etc/ssh/sshd_config.dpkg-dist"]
    );
}

#[test]
fn an_upgrade_that_touched_no_config_file_reports_an_empty_list() {
    assert!(kept_config_files("Setting up curl (8.5.0-2) ...\n").is_empty());
}

#[test]
fn failed_sources_are_reported_even_though_apt_update_exits_zero() {
    // The dangerous case: apt succeeds, one repository was unreachable, and a tool that only
    // checked the exit status puts a green tick over a half-stale index.
    let stderr = "W: Failed to fetch https://example.invalid/dists/resolute/InRelease\n\
                  W: Some index files failed to download.\n";

    assert_eq!(parse_failed_sources(stderr).len(), 2);
}

#[test]
fn a_clean_refresh_reports_no_failed_sources() {
    assert!(parse_failed_sources("Reading package lists...\n").is_empty());
}
