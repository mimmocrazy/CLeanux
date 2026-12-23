//! Phase 24J — `take_scans`, the atomic read-and-clear of `last_scan` used by
//! `remove_docker_items` to decide what a deletion request is allowed to touch.
//!
//! Phase 52 (renamed from `snapshot_scans`) made the function *take* rather than clone the
//! field, clearing it atomically with the read rather than only after the slow daemon work that
//! follows. A scan is single-use once read this way — the same take-and-clear-at-read-time
//! pattern `disk::DiskState::take_validated_targets` and `cleanup::CleanupState::take_validated`
//! already use — closing the race where a second, concurrent removal could otherwise see the
//! same still-present scan and validate its own request against data the first removal was
//! already acting on.
//!
//! Phase 60 removed the exited-container half of this function (and the `last_exited_scan`
//! field it used to read alongside `last_scan`) once the "Reclaimable space" card's own
//! container-removal path was retired in favour of the live container list's bulk-select — see
//! `docs/phases/phase-60.md`. What is left is a single-field take, still worth covering on its
//! own: that it returns the correct, current contents of the field, and that having done so it
//! leaves the field empty — the guarantee that makes a scan single-use.

use super::*;
use cleanux_docker::usage::{BuildCache, DanglingVolume};

fn scan() -> Reclaimable {
    Reclaimable {
        volumes: vec![DanglingVolume {
            name: "orphan_cache".into(),
            driver: "local".into(),
            mountpoint: "/var/lib/docker/volumes/orphan_cache/_data".into(),
            size_bytes: Some(1_073_741_824),
        }],
        images: Vec::new(),
        build_cache: BuildCache::default(),
        sizes_unknown: 0,
    }
}

#[test]
fn returns_none_before_any_scan_has_run() {
    let state = DockerState::default();

    let scan = take_scans(&state);

    assert!(scan.is_none());
}

#[test]
fn reflects_a_stored_scan() {
    let state = DockerState::default();
    *state.last_scan.lock().unwrap() = Some(scan());

    let taken = take_scans(&state);

    assert_eq!(taken, Some(self::scan()));
}

#[test]
fn taking_the_scan_clears_it() {
    let state = DockerState::default();
    *state.last_scan.lock().unwrap() = Some(scan());

    let _ = take_scans(&state);

    assert!(
        state.last_scan.lock().unwrap().is_none(),
        "a scan must be spent once it has been read, not left for a concurrent removal to reuse"
    );
}

#[test]
fn a_second_take_after_the_first_sees_nothing_left() {
    // The exact race this closes: two removals racing for the same scan. The second one to
    // call take_scans must see it already spent, not the same data the first one validated
    // against.
    let state = DockerState::default();
    *state.last_scan.lock().unwrap() = Some(scan());

    let first = take_scans(&state);
    let second = take_scans(&state);

    assert!(first.is_some());
    assert!(
        second.is_none(),
        "a concurrent removal must not be able to validate against a scan another removal already took"
    );
}
