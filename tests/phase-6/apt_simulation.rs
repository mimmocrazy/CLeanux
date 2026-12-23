//! Phase 6 — reading what `apt-get -s` says it would do.
//!
//! This parser is load-bearing twice over: it produces the preview the user confirms, and the
//! helper runs it again on its own simulation to decide whether to refuse. The case that
//! matters most is the last one in this file — a simulation containing `Remv` lines must be
//! recognised as removing packages, because that is what stops an "update" from deleting
//! software.

use cleanux_updates::{parse_apt_simulation, Simulation};

fn fixture(name: &str) -> String {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/phase-6/fixtures/");
    std::fs::read_to_string(format!("{path}{name}"))
        .unwrap_or_else(|e| panic!("cannot read fixture {name}: {e}"))
}

#[test]
fn the_real_phased_deferral_from_this_machine_is_understood() {
    // Captured from the development machine: apt lists two upgradable packages and then
    // installs neither, because Ubuntu's rollout has not reached this machine. The whole
    // phase exists because a tool that reports "2 updates" here would be misleading.
    let simulation = parse_apt_simulation(&fixture("apt-simulate-upgrade.txt"));

    assert!(simulation.parsed);
    assert_eq!(simulation.upgraded, 0);
    assert_eq!(simulation.not_upgraded, 2);
    assert!(simulation.install.is_empty());
    assert_eq!(
        simulation.phased,
        vec!["python3-software-properties", "software-properties-common"]
    );
    assert!(simulation.held_back.is_empty());
}

#[test]
fn a_named_package_brings_its_dependency_with_it() {
    // `--only-upgrade software-properties-common` also upgrades python3-software-properties.
    // The preview has to show that second package: the user did not ask for it by name.
    let simulation = parse_apt_simulation(&fixture("apt-simulate-only-upgrade.txt"));

    assert_eq!(simulation.upgraded, 2);
    assert_eq!(
        simulation.install,
        vec!["software-properties-common", "python3-software-properties"]
    );
    assert!(simulation.remove.is_empty());
}

#[test]
fn packages_kept_back_are_separated_from_packages_phased() {
    let simulation = parse_apt_simulation(&fixture("apt-simulate-held-back.txt"));

    assert_eq!(
        simulation.held_back,
        vec!["linux-generic", "linux-headers-generic"]
    );
    assert!(simulation.phased.is_empty());
    assert_eq!(simulation.install, vec!["curl"]);
    assert_eq!(simulation.not_upgraded, 2);
}

#[test]
fn a_simulation_that_removes_packages_is_recognised_as_such() {
    // The guard's input. If this assertion ever fails, the helper would run a transaction
    // that deletes software while reporting an upgrade.
    let simulation = parse_apt_simulation(&fixture("apt-simulate-with-removals.txt"));

    assert_eq!(simulation.remove, vec!["libfoo1", "obsolete-transitional"]);
    assert_eq!(simulation.to_remove, 2);
    assert!(simulation.install.contains(&"libfoo2".to_string()));
}

#[test]
fn the_summary_line_is_read_in_full() {
    let simulation = parse_apt_simulation(
        "Inst a (1 origin [amd64])\n2 upgraded, 1 newly installed, 3 to remove and 4 not upgraded.\n",
    );

    assert_eq!(
        (
            simulation.upgraded,
            simulation.newly_installed,
            simulation.to_remove,
            simulation.not_upgraded
        ),
        (2, 1, 3, 4)
    );
}

#[test]
fn output_with_no_summary_line_is_not_reported_as_a_parsed_simulation() {
    // An unreadable blob must not look like "nothing will happen": that is the one wrong
    // answer that would let a transaction through unexamined.
    let simulation = parse_apt_simulation("E: Unable to locate package nonexistent\n");

    assert!(!simulation.parsed);
    assert_eq!(
        simulation,
        Simulation {
            parsed: false,
            ..Simulation::default()
        }
    );
}

#[test]
fn garbled_output_does_not_panic() {
    for text in [
        "",
        "\0\0\0",
        "Inst",
        "Remv",
        "Inst \nRemv \n",
        "The following packages have been kept back:\n",
        "upgraded, newly installed",
    ] {
        let _ = parse_apt_simulation(text);
    }
}

#[test]
fn a_prose_block_ends_at_the_next_section_rather_than_swallowing_it() {
    let simulation = parse_apt_simulation(
        "The following packages have been kept back:\n  linux-generic\n\
         The following packages will be upgraded:\n  curl\n\
         1 upgraded, 0 newly installed, 0 to remove and 1 not upgraded.\n\
         Inst curl [1] (2 origin [amd64])\n",
    );

    assert_eq!(simulation.held_back, vec!["linux-generic"]);
    assert_eq!(simulation.install, vec!["curl"]);
}

#[test]
fn several_names_on_one_continuation_line_are_all_taken() {
    let simulation = parse_apt_simulation(
        "The following upgrades have been deferred due to phasing:\n  a b c\n  d\n\
         0 upgraded, 0 newly installed, 0 to remove and 4 not upgraded.\n",
    );

    assert_eq!(simulation.phased, vec!["a", "b", "c", "d"]);
}

#[test]
fn an_inst_line_contributes_only_the_package_name() {
    let simulation = parse_apt_simulation(
        "Inst software-properties-common [0.120] (0.120.1 Ubuntu:26.04/resolute-updates [all]) []\n\
         1 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n",
    );

    assert_eq!(simulation.install, vec!["software-properties-common"]);
}

#[test]
fn conf_lines_are_not_mistaken_for_installations() {
    // `Conf` is dpkg configuring what `Inst` already unpacked. Counting both would double
    // every package in the preview.
    let simulation = parse_apt_simulation(&fixture("apt-simulate-only-upgrade.txt"));

    assert_eq!(simulation.install.len(), 2);
}

#[test]
fn the_note_apt_prints_about_simulating_is_not_parsed_as_data() {
    let simulation = parse_apt_simulation(&fixture("apt-simulate-upgrade.txt"));

    assert!(!simulation
        .phased
        .iter()
        .any(|name| name.contains("simulation") || name.contains("apt-get")));
}

#[test]
fn a_removal_only_transaction_still_reports_its_removals() {
    let simulation = parse_apt_simulation(
        "Remv obsolete [1.0]\n0 upgraded, 0 newly installed, 1 to remove and 0 not upgraded.\n",
    );

    assert_eq!(simulation.remove, vec!["obsolete"]);
    assert!(simulation.parsed);
}

#[test]
fn a_purge_is_shown_in_the_preview_and_not_only_refused_by_the_helper() {
    // The helper stops this transaction either way. What this test protects is the user being
    // *shown* why: a preview that listed nothing, followed by a refusal naming packages the
    // screen never mentioned, tells someone their update was blocked without telling them what
    // it would have taken away.
    let simulation = parse_apt_simulation(&fixture("apt-simulate-with-purge.txt"));

    assert_eq!(
        simulation.remove,
        vec!["legacy-daemon", "obsolete-transitional"]
    );
    assert_eq!(simulation.install, vec!["bar"]);
    assert_eq!(simulation.to_remove, 2);
}

#[test]
fn a_purg_line_ends_a_prose_block_rather_than_being_read_as_a_package_name() {
    // Indented, which is the case the keyword check exists for: a prose block swallows
    // indented lines, so without `Purg ` in that list a removal could be filed away as the
    // name of a held-back package and vanish from the preview.
    let simulation = parse_apt_simulation(
        "The following packages have been kept back:\n  linux-generic\n\
         \x20 Purg legacy-daemon [3.1-2]\n\
         0 upgraded, 0 newly installed, 1 to remove and 1 not upgraded.\n",
    );

    assert_eq!(simulation.held_back, vec!["linux-generic"]);
    assert_eq!(simulation.remove, vec!["legacy-daemon"]);
}
