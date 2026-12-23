//! Phase 67 — no privileged action without a run against the real program.
//!
//! The unit tests answer for dnf, Flatpak and the others with text somebody wrote down, and two
//! wrong texts reached a release candidate. An action added to the enum turns this red until a
//! smoke test sends it.

const PROTOCOL: &str = include_str!("../../crates/cleanux-protocol/src/lib.rs");
const SCRIPTS: &str = concat!(
    include_str!("smoke-test-actions.sh"),
    include_str!("smoke-test-booted.sh")
);

#[test]
fn every_action_is_sent_by_a_smoke_test() {
    let names: Vec<&str> = PROTOCOL
        .lines()
        .filter(|line| line.trim_start().starts_with("Action::"))
        .filter_map(|line| line.split_once("=> \"")?.1.strip_suffix("\","))
        .collect();
    assert!(names.len() > 25, "only {} actions found", names.len());

    let missing: Vec<&str> = names
        .into_iter()
        .filter(|name| {
            let sent = format!("\"action\":\"{name}\"");
            !SCRIPTS.contains(&sent) && !SCRIPTS.contains(&sent.replace('"', "\\\""))
        })
        .collect();
    assert!(missing.is_empty(), "never sent for real: {missing:?}");
}
