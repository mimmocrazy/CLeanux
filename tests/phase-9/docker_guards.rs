//! Phase 9 — the guards between a click and a deletion.
//!
//! These run against the private helpers in `src-tauri/src/docker.rs`, because that is where
//! the promise of the confirmation dialog is actually kept: the user approves a list of names
//! with sizes beside them, and nothing outside that list may be removed on the strength of a
//! request the UI happened to send.
//!
//! The Tauri commands themselves need an `AppHandle` and a running webview, so the logic they
//! depend on is factored out and tested here; the round trip through the daemon is covered by
//! the fake-daemon suite, and the parts that need a real container are in `SMOKE.md`.

use super::*;
use cleanux_docker::usage::{BuildCache, DanglingVolume, UnusedImage};
use cleanux_docker::ContainerState;

fn container(name: &str, state: ContainerState) -> Container {
    Container {
        id: format!("{name}0123456789abcdef"),
        name: name.to_string(),
        image: "postgres:16".into(),
        state,
        status: "for the test".into(),
        ports: Vec::new(),
        project: Some("shop".into()),
        service: Some(name.to_string()),
        created_epoch: 1,
    }
}

fn scan() -> Reclaimable {
    Reclaimable {
        volumes: vec![
            DanglingVolume {
                name: "orphan_cache".into(),
                driver: "local".into(),
                mountpoint: "/var/lib/docker/volumes/orphan_cache/_data".into(),
                size_bytes: Some(1_073_741_824),
            },
            DanglingVolume {
                name: "unknown_size".into(),
                driver: "local".into(),
                mountpoint: "/var/lib/docker/volumes/unknown_size/_data".into(),
                size_bytes: None,
            },
        ],
        images: vec![UnusedImage {
            id: "sha256:bbbb".into(),
            tags: Vec::new(),
            size_bytes: 300_000_000,
            shared_bytes: 100_000_000,
            exclusive_bytes: 200_000_000,
            dangling: true,
            created_epoch: 1,
        }],
        build_cache: BuildCache::default(),
        sizes_unknown: 1,
    }
}

#[test]
fn an_item_the_scan_showed_is_measurable() {
    assert_eq!(
        measured_volume(&scan(), "orphan_cache"),
        Some(Some(1_073_741_824))
    );
    assert_eq!(measured_image(&scan(), "sha256:bbbb"), Some(200_000_000));
}

#[test]
fn an_item_the_scan_never_showed_has_no_measurement_and_is_refused() {
    // This is the containment rule: a request naming something the user was never shown cannot
    // be honoured, whatever the UI sent.
    assert_eq!(measured_volume(&scan(), "somebody_elses_database"), None);
    assert_eq!(measured_image(&scan(), "sha256:cccc"), None);
}

#[test]
fn an_image_is_measured_by_what_deleting_it_frees_not_by_its_size() {
    // 300 MB on disk, 100 MB shared with another image. Promising 300 would promise space that
    // never appears.
    assert_eq!(measured_image(&scan(), "sha256:bbbb"), Some(200_000_000));
}

#[test]
fn a_volume_of_unknown_size_is_still_removable_and_is_counted_separately() {
    // Known to the scan, so it may be removed; its size is unknown, so the total must not
    // pretend it contributed zero.
    assert_eq!(measured_volume(&scan(), "unknown_size"), Some(None));

    let mut outcome = Outcome::default();
    outcome.record_removed(Some(1_000));
    outcome.record_removed(None);

    let message = outcome.into_result().expect("two items were removed");
    assert!(
        message.contains("Removed 2 item(s), freeing 1000 bytes"),
        "{message}"
    );
    assert!(
        message.contains("whose size the daemon never reported"),
        "the unknown one must not be silently counted as zero: {message}"
    );
}

#[test]
fn a_refusal_is_reported_alongside_what_did_happen() {
    let mut outcome = Outcome::default();
    outcome.record_removed(Some(2_048));
    outcome.record_refusal("mystery_volume");

    let message = outcome.into_result().expect("one item was removed");

    assert!(
        message.contains("Removed 1 item(s), freeing 2048 bytes"),
        "{message}"
    );
    assert!(
        message.contains("1 item(s) were refused"),
        "a partial success must say what did not happen: {message}"
    );
}

#[test]
fn a_failure_from_the_daemon_is_carried_into_the_message() {
    let mut outcome = Outcome::default();
    outcome.record_removed(Some(10));
    outcome.record_failure("sha256:aaaa", "image is referenced by a stopped container");

    let message = outcome.into_result().expect("something was removed");

    assert!(
        message.contains("referenced by a stopped container"),
        "{message}"
    );
}

#[test]
fn removing_nothing_is_an_error_not_a_quiet_success() {
    // A success line over a deletion that did not happen is the Phase 7 bug this project keeps
    // testing for.
    let outcome = Outcome::default();
    let error = outcome.into_result().expect_err("nothing happened");

    assert!(error.contains("nothing was removed"), "{error}");
    assert!(error.contains("Scan again"), "{error}");
}

#[test]
fn a_daemon_failure_with_no_successes_reports_the_daemons_reason() {
    let mut outcome = Outcome::default();
    outcome.record_failure("orphan_cache", "volume is in use");

    let error = outcome.into_result().expect_err("nothing was removed");

    assert!(error.contains("volume is in use"), "{error}");
}

#[test]
fn an_image_id_is_shortened_the_way_docker_shows_it() {
    assert_eq!(short("sha256:abcdef0123456789abcdef"), "abcdef012345");
    assert_eq!(short("abcdef0123456789"), "abcdef012345");
    assert_eq!(short("short"), "short");
}

#[test]
fn a_stream_is_keyed_by_kind_and_container() {
    // Two kinds of stream on the same container are two streams; stopping the log drawer must
    // not stop the stats feeding the row behind it.
    assert_ne!(stream_key("logs", "aaaa"), stream_key("stats", "aaaa"));
    assert_eq!(stream_key("logs", "aaaa"), "logs:aaaa");
}

#[test]
fn permission_denied_is_explained_with_a_command_the_user_runs_themselves() {
    // Running `usermod` from a button would be granting root-equivalent access on a click.
    let status = explain(&DockerError::Http(
        cleanux_docker::HttpError::PermissionDenied("/var/run/docker.sock".into()),
    ));

    assert!(matches!(
        status.availability,
        Availability::PermissionDenied
    ));
    assert_eq!(
        status.fix_command.as_deref(),
        Some("sudo usermod -aG docker $USER")
    );
    let message = status.message.expect("there is an explanation");
    assert!(
        message.contains("equivalent to root"),
        "the user must be told what the docker group actually is: {message}"
    );
}

#[test]
fn a_missing_socket_is_not_presented_as_a_failure() {
    // Before Phase 37, `SocketMissing` always meant `NotInstalled` — `explain()` had no way to
    // tell that apart from "installed, just not running", which was the bug reported against
    // this tab. Now the distinction depends on `docker.service`'s `LoadState`, so this test
    // supplies it explicitly instead of asking the real system (whatever machine runs the suite
    // may or may not have Docker installed) — see `explain_with_load_state`'s doc comment. What
    // this test still guards, for both answers: a missing socket is never `Availability::Error`,
    // and never offers a `fix_command` the user can't act on.
    for load_state in [
        None,
        Some("not-found".to_string()),
        Some("loaded".to_string()),
    ] {
        let status = explain_with_load_state(
            &DockerError::Http(cleanux_docker::HttpError::SocketMissing(
                "/var/run/docker.sock".into(),
            )),
            || load_state.clone(),
        );

        assert!(
            matches!(
                status.availability,
                Availability::NotInstalled | Availability::NotRunning
            ),
            "LoadState={load_state:?} must not be presented as a failure: {:?}",
            status.availability
        );
        assert_eq!(status.fix_command, None);
    }
}

#[test]
fn a_stack_action_only_counts_the_containers_it_would_actually_change() {
    // The confirmation says "3 of 5 will be stopped". Counting all five would overstate what the
    // button does, and counting none of them would understate it.
    let running = container("db", ContainerState::Running);
    let exited = container("worker", ContainerState::Exited);

    assert!(would_change(&running, "stop"));
    assert!(!would_change(&exited, "stop"));
    assert!(!would_change(&running, "start"));
    assert!(would_change(&exited, "start"));
}

#[test]
fn a_restarting_container_counts_as_running_for_a_stop() {
    // A crash-looping container is the one people most want to stop. Treating `restarting` as
    // stopped would leave it out of the count and then out of the action.
    let flapping = container("api", ContainerState::Restarting);

    assert!(would_change(&flapping, "stop"));
    assert!(!would_change(&flapping, "start"));
}

#[test]
fn a_restart_changes_every_container_whatever_state_it_is_in() {
    for state in [
        ContainerState::Running,
        ContainerState::Exited,
        ContainerState::Created,
    ] {
        assert!(would_change(&container("any", state), "restart"));
    }
}

#[test]
fn only_the_three_known_stack_actions_are_accepted() {
    assert_eq!(stack_verbs("stop").expect("known"), ("stop", "stopped"));
    assert_eq!(stack_verbs("start").expect("known"), ("start", "started"));

    // The frontend sends this string. The backend does not take its word for it.
    let error = stack_verbs("remove").expect_err("refused");
    assert!(error.contains("not a stack action"), "{error}");
    assert!(error.contains("remove"), "{error}");
}

#[test]
fn a_stack_where_one_container_failed_is_an_error_carrying_what_did_work() {
    let failed = vec!["worker: the daemon refused (HTTP 409): already stopped".to_string()];
    let error = stack_outcome(Some("shop"), "stopped", 3, 0, &failed)
        .expect_err("a partial result is not a success");

    assert!(error.contains("3 container(s) stopped"), "{error}");
    assert!(error.contains("1 failed"), "{error}");
    assert!(error.contains("worker"), "{error}");
}

#[test]
fn a_stack_already_in_the_requested_state_says_so_rather_than_claiming_work() {
    let message = stack_outcome(Some("shop"), "started", 0, 4, &[]).expect("nothing failed");

    assert!(message.contains("nothing to do"), "{message}");
    assert!(message.contains("all 4 container(s)"), "{message}");
}

#[test]
fn containers_outside_a_stack_are_named_as_their_own_group() {
    // `None` is a real group in this UI, not an absence to paper over with "Stack ".
    let message = stack_outcome(None, "stopped", 2, 0, &[]).expect("nothing failed");

    assert!(
        message.starts_with("Containers outside a stack"),
        "{message}"
    );
    assert!(!message.contains("Stack "), "{message}");
}

#[test]
fn a_partly_skipped_stack_reports_both_numbers() {
    let message = stack_outcome(Some("shop"), "stopped", 2, 3, &[]).expect("nothing failed");

    assert!(message.contains("2 container(s) stopped"), "{message}");
    assert!(message.contains("3 already stopped"), "{message}");
}

#[test]
fn resolving_a_preview_finds_every_name_that_is_still_there() {
    let db = container("db", ContainerState::Running);
    let worker = container("worker", ContainerState::Running);
    let current = vec![db.clone(), worker.clone()];
    let names = vec!["db".to_string(), "worker".to_string()];

    let (found, failed) = resolve_preview(&names, &current);

    assert_eq!(
        found.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(),
        vec!["db", "worker"]
    );
    assert!(failed.is_empty());
}

#[test]
fn a_container_removed_since_the_preview_is_a_named_failure_not_a_silent_gap() {
    // `worker` was on screen when the user confirmed. If it was `docker rm`'d in the meantime,
    // dropping it from the loop with no trace would make a 2-container stack action report as
    // if it had only ever been about `db` — the "1 failed" the user is owed disappears with it.
    let db = container("db", ContainerState::Running);
    let current = vec![db.clone()];
    let names = vec!["db".to_string(), "worker".to_string()];

    let (found, failed) = resolve_preview(&names, &current);

    assert_eq!(found.len(), 1);
    assert_eq!(found[0].name, "db");
    assert_eq!(failed.len(), 1);
    assert!(failed[0].contains("worker"), "{failed:?}");
    assert!(failed[0].contains("no longer exists"), "{failed:?}");
}

#[test]
fn resolving_a_preview_never_reaches_for_a_name_that_was_not_in_it() {
    // A container that joined the project after the preview was taken must never be picked up
    // just because it happens to be sitting in `current` — only names that were actually shown
    // to the user can come back in `found`.
    let db = container("db", ContainerState::Running);
    let newcomer = container("cache", ContainerState::Running);
    let current = vec![db.clone(), newcomer];
    let names = vec!["db".to_string()];

    let (found, failed) = resolve_preview(&names, &current);

    assert_eq!(found.len(), 1);
    assert_eq!(found[0].name, "db");
    assert!(failed.is_empty());
}

#[test]
fn a_stopped_daemon_is_told_apart_from_a_missing_one() {
    let status = explain(&DockerError::Http(cleanux_docker::HttpError::Refused(
        "/var/run/docker.sock".into(),
    )));

    assert!(matches!(status.availability, Availability::NotRunning));
    let message = status.message.expect("there is an explanation");
    assert!(message.contains("not running"), "{message}");
}
