//! Phase 76 — the helper has a second home on systems whose `/usr` is read-only.

use super::{choose_path, LOCAL_HELPER, PACKAGED_HELPER};

#[test]
fn the_packaged_helper_is_used_wherever_it_exists() {
    assert_eq!(choose_path(|_| true), PACKAGED_HELPER);
    assert_eq!(choose_path(|path| path == PACKAGED_HELPER), PACKAGED_HELPER);
}

#[test]
fn an_image_based_system_uses_the_one_in_usr_local() {
    assert_eq!(choose_path(|path| path == LOCAL_HELPER), LOCAL_HELPER);
}

#[test]
fn with_neither_the_message_names_the_usual_place() {
    assert_eq!(choose_path(|_| false), PACKAGED_HELPER);
}

#[test]
fn both_are_the_paths_their_policies_name() {
    let packaged = include_str!("../../packaging/polkit/org.cleanux.helper.policy");
    let local = include_str!("../../packaging/polkit/org.cleanux.helper.local.policy");
    assert!(packaged.contains(&format!("exec.path\">{PACKAGED_HELPER}<")));
    assert!(local.contains(&format!("exec.path\">{LOCAL_HELPER}<")));
}
