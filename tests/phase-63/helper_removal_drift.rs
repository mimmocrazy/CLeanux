//! Phase 63 — the plan about to run must be the plan that was confirmed.

use super::drift_from_confirmed;

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_string()).collect()
}

#[test]
fn the_same_packages_in_any_order_are_the_same_plan() {
    assert_eq!(
        drift_from_confirmed(&names(&["a", "b"]), &names(&["b", "a"])),
        None
    );
}

#[test]
fn a_change_in_either_direction_is_named() {
    let grown = drift_from_confirmed(&names(&["a", "gdm3"]), &names(&["a"])).unwrap();
    assert!(grown.contains("now also remove gdm3"), "{grown}");

    let shrunk = drift_from_confirmed(&names(&["a"]), &names(&["a", "b"])).unwrap();
    assert!(shrunk.contains("no longer remove b"), "{shrunk}");

    let both = drift_from_confirmed(&names(&["a", "c"]), &names(&["a", "b"])).unwrap();
    assert!(
        both.contains("remove c") && both.contains("remove b"),
        "{both}"
    );
}
