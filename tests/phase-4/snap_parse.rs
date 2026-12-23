//! Phase 4 — parsing snapd's REST reply into the list the user is shown.
//!
//! Every test here runs against a captured fixture. Nothing opens the live snapd socket:
//! the machine running the suite may not have snapd at all, and a test whose result depends
//! on what happens to be installed is not a test.

use std::fs;
use std::path::PathBuf;

use cleanux_snap::{
    disabled_revisions, parse_snapd_snaps, split_http_body, total_size, SnapRevision,
};

fn fixture(name: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/phase-4/fixtures")
        .join(name);
    fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

fn find<'a>(all: &'a [SnapRevision], selector: &str) -> &'a SnapRevision {
    all.iter()
        .find(|revision| revision.selector == selector)
        .unwrap_or_else(|| panic!("{selector} is missing from the parsed list"))
}

#[test]
fn parses_a_real_snapd_reply() {
    let all = parse_snapd_snaps(&fixture("snapd-snaps-all.json")).expect("fixture must parse");

    assert!(!all.is_empty(), "the fixture has entries");
    assert!(
        all.iter().any(|revision| revision.is_active),
        "at least one revision is the one in use"
    );
    assert!(
        all.iter().any(|revision| !revision.is_active),
        "the fixture was captured on a machine with old revisions kept"
    );
}

#[test]
fn distinguishes_the_active_revision_from_the_one_kept_on_disk() {
    let all = parse_snapd_snaps(&fixture("snapd-snaps-all.json")).expect("fixture must parse");

    // Two revisions of one snap: 658 superseded, 661 in use.
    assert!(!find(&all, "brave:658").is_active);
    assert!(find(&all, "brave:661").is_active);
}

#[test]
fn disabled_revisions_never_include_an_active_one() {
    let all = parse_snapd_snaps(&fixture("snapd-snaps-all.json")).expect("fixture must parse");
    let removable = disabled_revisions(&all);

    assert!(!removable.is_empty(), "the fixture has removable revisions");
    for revision in &removable {
        assert!(
            !revision.is_active,
            "CRITICAL: {} is in use but was offered for removal",
            revision.selector
        );
    }
}

#[test]
fn selector_is_name_colon_revision() {
    let all = parse_snapd_snaps(&fixture("snapd-snaps-all.json")).expect("fixture must parse");
    let brave = find(&all, "brave:658");

    assert_eq!(brave.name, "brave");
    assert_eq!(brave.revision, "658");
    assert_eq!(brave.selector, format!("{}:{}", brave.name, brave.revision));
}

#[test]
fn sizes_come_through_and_add_up() {
    let all = parse_snapd_snaps(&fixture("snapd-snaps-all.json")).expect("fixture must parse");
    let brave = find(&all, "brave:658");

    assert_eq!(brave.size_bytes, 211_050_496);

    let removable = disabled_revisions(&all);
    let expected: u64 = removable.iter().map(|revision| revision.size_bytes).sum();
    assert_eq!(total_size(&removable), expected);
}

#[test]
fn a_sideloaded_x_revision_survives_parsing() {
    // snapd assigns `x1`, `x2`… to locally installed snaps. Treating a revision as a number
    // would drop them, and they are exactly the ones nothing else ever cleans up.
    let json = r#"{"type":"sync","status-code":200,"result":[
        {"name":"mytest","revision":"x1","status":"installed","installed-size":42,
         "version":"1.0","channel":""}]}"#;

    let all = parse_snapd_snaps(json).expect("must parse");
    assert_eq!(all[0].revision, "x1");
    assert_eq!(all[0].selector, "mytest:x1");
    assert!(!all[0].is_active);
}

#[test]
fn an_unknown_status_is_not_treated_as_active() {
    // "not active" is the question that matters, so a status snapd has not documented yet
    // lands on the removable side of the fence — but it is still shown to the user before
    // anything happens to it.
    let json = r#"{"type":"sync","result":[
        {"name":"mytest","revision":"3","status":"something-new","installed-size":1}]}"#;

    let all = parse_snapd_snaps(json).expect("must parse");
    assert!(!all[0].is_active);
}

#[test]
fn an_empty_result_is_an_empty_list_not_an_error() {
    let all = parse_snapd_snaps(r#"{"type":"sync","result":[]}"#).expect("must parse");
    assert!(all.is_empty());
    assert!(disabled_revisions(&all).is_empty());
    assert_eq!(total_size(&all), 0);
}

#[test]
fn malformed_input_is_an_error_not_a_panic_and_not_an_empty_list() {
    // The distinction matters: an empty list means "nothing to clean", and a parse failure
    // that returned one would show the user a clean machine that is not clean.
    for bad in [
        "",
        "not json at all",
        "{}",
        r#"{"result":"not-a-list"}"#,
        r#"{"result":[{"name":"x"}]}"#,
        r#"{"result":[{"name":"x","revision":1,"status":"active"}]}"#,
        "{\"result\":[",
    ] {
        assert!(
            parse_snapd_snaps(bad).is_err(),
            "{bad:?} should be reported as unreadable, not silently accepted"
        );
    }
}

#[test]
fn missing_optional_fields_default_rather_than_failing() {
    // version and channel are cosmetic; snapd omits channel for sideloaded snaps.
    let json = r#"{"result":[{"name":"mytest","revision":"x1","status":"installed"}]}"#;
    let all = parse_snapd_snaps(json).expect("must parse");

    assert_eq!(all[0].version, "");
    assert_eq!(all[0].channel, "");
    assert_eq!(all[0].size_bytes, 0);
}

#[test]
fn splits_a_plain_http_response() {
    let raw = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"result\":[]}";
    assert_eq!(split_http_body(raw).unwrap(), "{\"result\":[]}");
}

#[test]
fn decodes_a_chunked_http_response() {
    let raw = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n\
               7\r\n{\"resul\r\n6\r\nt\":[]}\r\n0\r\n\r\n";
    assert_eq!(split_http_body(raw).unwrap(), "{\"result\":[]}");
}

#[test]
fn a_chunk_size_landing_inside_a_character_is_an_error_not_a_panic() {
    // The decoder used to slice the reply as a `&str` at a byte offset snapd chose. When that
    // offset falls inside a multi-byte character — here a declared size of 1 against a body
    // starting with "é", which is two bytes — `&remainder[..1]` panics with "byte index is not
    // a char boundary". A crash in the unprivileged app, from a reply it was handed.
    //
    // snap summaries and publisher names are full of non-ASCII, so the ingredient is ordinary
    // even though a size line disagreeing with the bytes after it is not.
    let raw = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\néditeur\r\n0\r\n\r\n";

    assert!(
        split_http_body(raw).is_err(),
        "a size line that disagrees with the body is a refusal, never a panic"
    );
}

#[test]
fn a_char_boundary_preserving_split_round_trips() {
    // The split point below lands exactly where "é" ends, so neither chunk's declared size
    // disagrees with a character boundary — this was never the scenario that panicked, even in
    // the old `&str`-slicing decoder. It stays as a sanity check that correctly sized chunks
    // carrying non-ASCII text still reassemble byte-for-byte; the actual crash this module
    // guards against is `a_chunk_size_landing_inside_a_character_is_an_error_not_a_panic` above.
    let body = "{\"summary\":\"éditeur älter 日本\"}";
    let (first, second) = body.as_bytes().split_at(14);
    let raw = format!(
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{}\r\n{:x}\r\n{}\r\n0\r\n\r\n",
        first.len(),
        std::str::from_utf8(first).expect("split at a character boundary on purpose"),
        second.len(),
        std::str::from_utf8(second).expect("split at a character boundary on purpose"),
    );

    assert_eq!(split_http_body(&raw).unwrap(), body);
}

#[test]
fn a_non_200_reply_is_an_error() {
    let raw = "HTTP/1.1 403 Forbidden\r\n\r\n{}";
    assert!(split_http_body(raw).is_err());
}

#[test]
fn a_truncated_reply_is_an_error_not_a_panic() {
    for bad in [
        "",
        "HTTP/1.1 200 OK",
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nZZ\r\n",
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nff\r\nshort",
    ] {
        assert!(split_http_body(bad).is_err(), "{bad:?} should be rejected");
    }
}
