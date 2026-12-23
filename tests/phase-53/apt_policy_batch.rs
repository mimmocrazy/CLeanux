//! Phase 53 — batching `apt-cache policy` for every phased package into one call.
//!
//! `scan_apt` used to call `apt-cache policy -- <name>` once per phased package. The command
//! accepts multiple names in one call and prints one self-contained stanza per package, each
//! opening with an unindented `<name>:` header line — confirmed present even in the
//! single-package fixture `tests/phase-6/fixtures/apt-cache-policy-phased.txt` already uses.
//! `split_policy_stanzas` is what turns a combined call's output back into per-package text so
//! the existing, unchanged `parse_phasing` can still read one package at a time.

use cleanux_updates::{parse_phasing, split_policy_stanzas};

fn fixture(name: &str) -> String {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/phase-53/fixtures/"
    );
    std::fs::read_to_string(format!("{path}{name}"))
        .unwrap_or_else(|e| panic!("cannot read fixture {name}: {e}"))
}

#[test]
fn a_two_package_batch_splits_into_the_right_stanza_per_name() {
    let text = fixture("apt-cache-policy-batch-two.txt");
    let stanzas = split_policy_stanzas(&text);

    assert_eq!(stanzas.len(), 2);
    assert!(stanzas.contains_key("python3-software-properties"));
    assert!(stanzas.contains_key("firefox"));
}

#[test]
fn a_three_package_batch_splits_into_the_right_stanza_per_name() {
    let text = fixture("apt-cache-policy-batch-three.txt");
    let stanzas = split_policy_stanzas(&text);

    assert_eq!(stanzas.len(), 3);
    for name in ["python3-software-properties", "firefox", "gnome-shell"] {
        assert!(stanzas.contains_key(name), "missing stanza for {name}");
    }
}

#[test]
fn each_stanza_round_trips_through_parse_phasing_to_the_right_percentage() {
    let text = fixture("apt-cache-policy-batch-three.txt");
    let stanzas = split_policy_stanzas(&text);

    assert_eq!(
        parse_phasing(stanzas["python3-software-properties"]),
        Some(10)
    );
    assert_eq!(parse_phasing(stanzas["firefox"]), Some(60));
    assert_eq!(parse_phasing(stanzas["gnome-shell"]), Some(25));
}

#[test]
fn a_stanza_never_leaks_into_its_neighbour() {
    // firefox's own stanza must not contain gnome-shell's percentage, or vice versa — proof
    // the split boundary lands exactly at the next header, not somewhere inside its body.
    let text = fixture("apt-cache-policy-batch-three.txt");
    let stanzas = split_policy_stanzas(&text);

    assert!(!stanzas["firefox"].contains("gnome-shell"));
    assert!(!stanzas["firefox"].contains("(phased 25%)"));
    assert!(!stanzas["gnome-shell"].contains("firefox"));
    assert!(!stanzas["gnome-shell"].contains("(phased 60%)"));
}

#[test]
fn a_single_package_call_still_splits_into_exactly_one_stanza() {
    // The real single-package fixture from Phase 6 — confirms the batching code path handles
    // the degenerate one-package case identically to what `parse_phasing` already read
    // directly before this phase.
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/phase-6/fixtures/apt-cache-policy-phased.txt"
    );
    let text = std::fs::read_to_string(path).expect("phase-6 fixture must exist");
    let stanzas = split_policy_stanzas(&text);

    assert_eq!(stanzas.len(), 1);
    assert_eq!(
        parse_phasing(stanzas["python3-software-properties"]),
        Some(10)
    );
}

#[test]
fn empty_input_splits_into_no_stanzas() {
    let stanzas = split_policy_stanzas("");
    assert!(stanzas.is_empty());
}

#[test]
fn text_with_no_header_line_splits_into_no_stanzas() {
    let stanzas = split_policy_stanzas("  Installed: 1.0\n  Candidate: 1.1\n");
    assert!(stanzas.is_empty());
}
