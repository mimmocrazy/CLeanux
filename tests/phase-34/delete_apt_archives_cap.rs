//! Phase 34 — the `DeleteAptArchives` path-count cap (rust-review finding RESEXHAUST-001).
//!
//! Every other list-shaped `Action` variant (`PurgePackages`, `RemoveSnapRevisions`,
//! `UpgradePackages`, `RefreshSnaps`, `IdentifySockets`) bounds how many elements one
//! request may carry before the helper does per-element filesystem/syscall work.
//! `DeleteAptArchives` was the one exception — it rejected only an empty list, with no
//! upper bound, letting a caller pack an attacker-chosen number of paths into one request
//! and force `canonicalize()`/`stat`/`unlinkat` per entry. This exercises `Action::validate()`
//! directly (no helper subprocess, no filesystem) — the same layer the security review
//! traced the missing check to.

use std::path::PathBuf;

use cleanux_protocol::{Action, MAX_DELETE_PATHS};

fn delete_action(paths: Vec<PathBuf>) -> Action {
    Action::DeleteAptArchives { paths }
}

#[test]
fn refuses_an_empty_path_list() {
    let action = delete_action(vec![]);

    let err = action
        .validate()
        .expect_err("an empty list must be rejected");
    assert!(err.contains("no paths"));
}

#[test]
fn accepts_a_list_at_the_cap() {
    // Every path is nonsense, so validation fails on `confine_to_apt_archives` — but that
    // must happen *after* the length check passes, i.e. the error must not mention "too many".
    let paths: Vec<PathBuf> = (0..MAX_DELETE_PATHS)
        .map(|i| PathBuf::from(format!("/var/cache/apt/archives/pkg{i}.deb")))
        .collect();
    let action = delete_action(paths);

    let err = action
        .validate()
        .expect_err("nonexistent paths still fail confinement");
    assert!(!err.contains("too many"));
}

#[test]
fn refuses_more_paths_than_the_cap_allows() {
    // The regression this test guards: previously only `paths.is_empty()` was checked, so a
    // request with thousands of entries validated successfully and drove an unbounded number
    // of `canonicalize()`/`stat`/`unlinkat` calls in the helper.
    let paths: Vec<PathBuf> = (0..MAX_DELETE_PATHS + 1)
        .map(|i| PathBuf::from(format!("/var/cache/apt/archives/pkg{i}.deb")))
        .collect();
    let action = delete_action(paths);

    let err = action
        .validate()
        .expect_err("a list past the cap must be rejected");
    assert!(
        err.contains("too many"),
        "unexpected rejection reason: {err}"
    );
}
