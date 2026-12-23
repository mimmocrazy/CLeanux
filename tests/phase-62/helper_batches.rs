//! Phase 62 — clearing a package cache larger than one helper request.
//!
//! Found on a fresh Ubuntu desktop with 892 downloaded packages: the app asked for the password
//! and then refused the whole deletion, because one request may name 256 files. The ceiling
//! stays; the app sends several requests. `send` stands in for the helper, so nothing here
//! touches a real cache or raises a prompt.

use super::*;

fn paths(count: usize) -> Vec<PathBuf> {
    (0..count)
        .map(|n| PathBuf::from(format!("/var/cache/apt/archives/package-{n}.deb")))
        .collect()
}

fn deleted(batch: &[PathBuf]) -> Result<ActionResult, String> {
    Ok(ActionResult::Deleted {
        count: batch.len(),
        bytes_freed: batch.len() as u64 * 10,
    })
}

#[test]
fn a_large_cache_is_deleted_in_requests_the_helper_accepts() {
    let all = paths(892);
    let mut sent = Vec::new();
    let message = delete_in_batches(&all, |batch, _| {
        let outcome = deleted(&batch);
        sent.push(batch);
        outcome
    });

    assert_eq!(
        message.unwrap(),
        "Deleted 892 file(s), freeing 8920 bytes",
        "the outcome covers every request, not the last one"
    );
    assert_eq!(
        sent.iter().map(Vec::len).collect::<Vec<_>>(),
        [256, 256, 256, 124]
    );
    assert_eq!(sent.concat(), all, "each reviewed file once, in order");
}

#[test]
fn a_cache_that_fits_is_one_request() {
    let mut requests = 0;
    delete_in_batches(&paths(MAX_DELETE_PATHS), |batch, cancelled| {
        requests += 1;
        assert_eq!(cancelled, "deleted");
        deleted(&batch)
    })
    .unwrap();
    assert_eq!(requests, 1);
}

#[test]
fn a_cancelled_password_stops_before_the_second_request() {
    let mut requests = 0;
    let error = delete_in_batches(&paths(600), |_, cancelled| {
        requests += 1;
        Err(format!(
            "Authentication was cancelled; nothing was {cancelled}"
        ))
    })
    .unwrap_err();
    assert_eq!(error, "Authentication was cancelled; nothing was deleted");
    assert_eq!(requests, 1);
}

#[test]
fn a_later_failure_says_what_is_already_gone() {
    let mut requests = 0;
    let error = delete_in_batches(&paths(600), |batch, cancelled| {
        requests += 1;
        if requests == 2 {
            return Err(format!(
                "Authentication was cancelled; nothing was {cancelled}"
            ));
        }
        deleted(&batch)
    })
    .unwrap_err();
    assert_eq!(
        error,
        "stopped after 256 file(s), freeing 2560 bytes. Authentication was cancelled; nothing \
         was deleted after that"
    );
    assert_eq!(requests, 2, "nothing is sent after a failure");
}

#[test]
fn a_request_the_helper_would_refuse_never_reaches_the_password_prompt() {
    // The path does not exist, so even a regression could not run anything as root.
    let error = call_helper(
        "/nonexistent/cleanux-helper",
        Action::UpgradePackages {
            names: vec!["bash".to_string(); cleanux_protocol::MAX_UPGRADE_PACKAGES + 1],
        },
        "upgraded",
    )
    .unwrap_err();
    assert!(error.contains("too many"), "{error}");
}
