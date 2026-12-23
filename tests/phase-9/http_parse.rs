//! Phase 9 — the hand-written HTTP client, over bytes.
//!
//! This crate writes its own HTTP because the alternative was a large dependency for a handful
//! of local socket requests. The bargain only holds if the parser is tested harder than a
//! borrowed one would have been: everything here runs on byte slices, with no daemon and no
//! socket, and the cases are the ones a real daemon actually produces — chunked bodies split
//! across reads, a `Connection: close` body with no length, and Docker's own error documents.

use cleanux_docker::http::{
    build_request, decode_chunked, parse_head, ChunkedDecoder, HttpError, JsonFrames, Response,
};

fn head_of(raw: &str) -> Option<cleanux_docker::http::Head> {
    parse_head(raw.as_bytes()).expect("head should parse")
}

#[test]
fn a_status_line_and_headers_are_read() {
    let raw = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}";
    let head = head_of(raw).expect("head is complete");

    assert_eq!(head.status, 200);
    assert_eq!(head.content_length(), Some(2));
    assert_eq!(head.header("content-type"), Some("application/json"));
    // The body starts after the blank line, not at the end of the buffer.
    assert_eq!(&raw.as_bytes()[head.body_offset..], b"{}");
}

#[test]
fn a_header_is_found_whatever_its_capitalisation() {
    // Docker has shipped both `Api-Version` and `API-Version` in different releases, so this is
    // not a hypothetical.
    let head = head_of("HTTP/1.1 200 OK\r\nAPI-Version: 1.43\r\n\r\n").expect("head is complete");

    assert_eq!(head.header("api-version"), Some("1.43"));
    assert_eq!(head.header("Api-Version"), Some("1.43"));
}

#[test]
fn an_incomplete_head_is_not_an_error() {
    // The stream reader asks after every read; "not yet" has to be distinguishable from "bad".
    assert!(parse_head(b"HTTP/1.1 200 OK\r\nContent-Len")
        .expect("partial head is not a failure")
        .is_none());
}

#[test]
fn a_response_that_is_not_http_is_refused() {
    let error = parse_head(b"NOT-HTTP 200 OK\r\n\r\n").expect_err("should be refused");
    assert!(matches!(error, HttpError::Malformed(_)));
}

#[test]
fn a_header_without_a_colon_is_refused_rather_than_skipped() {
    // Silently dropping it would let a malformed response hide a field the caller depends on.
    let error = parse_head(b"HTTP/1.1 200 OK\r\nthis is not a header\r\n\r\n")
        .expect_err("should be refused");
    assert!(matches!(error, HttpError::Malformed(_)));
}

#[test]
fn a_head_that_never_ends_is_refused_at_the_limit() {
    let mut raw = b"HTTP/1.1 200 OK\r\n".to_vec();
    raw.extend(std::iter::repeat_n(
        b'x',
        cleanux_docker::http::MAX_HEAD_BYTES + 1,
    ));

    let error = parse_head(&raw).expect_err("should be refused");
    assert!(matches!(error, HttpError::Malformed(_)));
}

#[test]
fn a_chunked_body_decodes_to_its_payload() {
    let (decoded, complete) = decode_chunked(b"4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n", 1024)
        .expect("well-formed chunked body");

    assert_eq!(decoded, b"Wikipedia");
    assert!(complete);
}

#[test]
fn a_chunked_body_that_stops_early_is_reported_as_incomplete() {
    // The daemon closing mid-body must not look like a short but finished answer.
    let (decoded, complete) =
        decode_chunked(b"4\r\nWiki\r\n5\r\npedi", 1024).expect("partial body still decodes");

    assert_eq!(decoded, b"Wiki");
    assert!(!complete);
}

#[test]
fn chunk_extensions_are_ignored() {
    let (decoded, complete) =
        decode_chunked(b"4;name=value\r\nWiki\r\n0\r\n\r\n", 1024).expect("extensions are legal");

    assert_eq!(decoded, b"Wiki");
    assert!(complete);
}

#[test]
fn a_chunk_header_split_across_reads_is_reassembled() {
    // This is the case that separates an incremental decoder from a buffered one, and the one a
    // stats stream hits in practice.
    let mut decoder = ChunkedDecoder::new(1024);

    // Nothing comes out while the first chunk is still short of its declared length.
    assert!(decoder.push(b"4\r\nWi").expect("partial chunk").is_empty());
    // This read completes chunk one and leaves the size line of chunk two half-written.
    assert_eq!(decoder.push(b"ki\r\n5").expect("first chunk done"), b"Wiki");
    assert!(!decoder.is_complete());
    let bytes = decoder.push(b"\r\npedia\r\n0\r\n\r\n").expect("completed");

    assert_eq!(bytes, b"pedia");
    assert!(decoder.is_complete());
}

#[test]
fn a_chunk_spanning_many_reads_is_charged_against_the_cap_once() {
    // The bug this covers: an incomplete chunk left the cursor unmoved, so the next push
    // re-parsed the same size line and added the same bytes to the running total again. A
    // chunk larger than one read was counted once per read, and `GET /system/df` on a machine
    // with many images — the largest thing this crate reads, and the one behind the cleanup
    // scan — failed as TooLarge with nothing in it anywhere near the cap.
    let payload = vec![b'x'; 700];
    let mut decoder = ChunkedDecoder::new(1024);

    let mut body = format!("{:x}\r\n", payload.len()).into_bytes();
    body.extend_from_slice(&payload);
    body.extend_from_slice(b"\r\n0\r\n\r\n");

    // Delivered in 100-byte reads, as a socket would: eight reads over one 700-byte chunk.
    let mut bytes = Vec::new();
    for read in body.chunks(100) {
        bytes.extend_from_slice(&decoder.push(read).expect("700 bytes is under a 1024 cap"));
    }

    assert_eq!(bytes, payload);
    assert!(decoder.is_complete());
}

#[test]
fn a_long_lived_stream_is_not_closed_by_its_own_accumulated_history() {
    // `max_frame_bytes` bounds a frame, not a lifetime. A stats stream delivers a sample every
    // second for hours and hands each one straight to its callback; a running total across all
    // of them would eventually trip the cap on a stream where nothing ever went wrong.
    let mut decoder = ChunkedDecoder::new(64);

    for _ in 0..500 {
        let bytes = decoder
            .push(b"8\r\n{\"cpu\":1}\r\n")
            .expect("each frame is 8 bytes");
        assert_eq!(bytes, b"{\"cpu\":1}"[..8].to_vec());
    }

    // 500 frames is 4000 bytes through a decoder capped at 64, and it is still running.
    assert!(!decoder.is_complete());
}

#[test]
fn bytes_held_back_across_pushes_are_bounded_too() {
    // The other half of dropping the lifetime counter. With the cap now checked per push
    // rather than accumulated, the bytes retained between pushes need their own bound — a peer
    // that keeps sending without ever completing a chunk must not be able to grow the buffer
    // indefinitely just because no single push exceeded the cap.
    let mut decoder = ChunkedDecoder::new(256);

    let error = loop {
        match decoder.push(&[b'x'; 64]) {
            Ok(_) => {}
            Err(error) => break error,
        }
    };

    assert_eq!(error, HttpError::TooLarge(256));
}

#[test]
fn a_chunk_size_that_is_not_hexadecimal_is_refused() {
    let error = decode_chunked(b"zz\r\nWiki\r\n", 1024).expect_err("should be refused");
    assert!(matches!(error, HttpError::Malformed(_)));
}

#[test]
fn a_chunked_body_over_the_cap_is_refused_rather_than_allocated() {
    // The length is a number the *daemon* wrote. Believing it before checking it is how a
    // client gets talked into an unbounded allocation.
    let error = decode_chunked(b"ffffffff\r\n", 4096).expect_err("should be refused");
    assert_eq!(error, HttpError::TooLarge(4096));
}

#[test]
fn a_request_carries_the_body_and_its_length() {
    let raw = build_request("POST", "/build/prune", Some(b"{}")).expect("valid request");
    let text = String::from_utf8(raw).expect("ASCII request");

    assert!(text.starts_with("POST /build/prune HTTP/1.1\r\n"));
    assert!(text.contains("Content-Length: 2\r\n"));
    assert!(text.ends_with("\r\n\r\n{}"));
}

#[test]
fn a_path_carrying_a_newline_cannot_become_two_requests() {
    // Identifiers are validated by `validate_ref` before they get here; this is the second lock
    // on the same door, and the one that holds if a caller ever forgets the first.
    for path in [
        "/containers/abc\r\nX-Evil: 1/start",
        "/containers/a b/start",
        "/containers/abc\n/start",
        "relative/path",
        "",
    ] {
        assert!(
            build_request("GET", path, None).is_err(),
            "{path:?} should never reach a request line"
        );
    }
}

#[test]
fn the_daemons_own_explanation_is_what_a_failure_reports() {
    // "No such image" tells the user what to do next; "HTTP 404" does not.
    let response = Response {
        status: 404,
        headers: Vec::new(),
        body: br#"{"message":"No such image: nginx:latest"}"#.to_vec(),
    };

    assert_eq!(response.error_message(), "No such image: nginx:latest");
    assert!(!response.is_success());
}

#[test]
fn a_failure_without_a_message_still_says_something_useful() {
    let response = Response {
        status: 500,
        headers: Vec::new(),
        body: Vec::new(),
    };

    assert_eq!(response.error_message(), "the daemon answered HTTP 500");
}

#[test]
fn json_documents_are_split_on_structure_not_on_newlines() {
    // The stats stream sends objects back to back with no separator, and a pretty-printing
    // daemon would break any newline-based splitter.
    let mut frames = JsonFrames::new(1024);

    let documents = frames
        .push(br#"{"a":1}{"b":{"c":2}}"#)
        .expect("two complete documents");

    assert_eq!(documents.len(), 2);
    assert_eq!(documents[0], br#"{"a":1}"#);
    assert_eq!(documents[1], br#"{"b":{"c":2}}"#);
}

#[test]
fn a_brace_inside_a_string_does_not_end_a_document() {
    let mut frames = JsonFrames::new(1024);

    let documents = frames
        .push(br#"{"name":"weird}\"name"}"#)
        .expect("one document");

    assert_eq!(documents.len(), 1);
    assert_eq!(documents[0], br#"{"name":"weird}\"name"}"#);
}

#[test]
fn a_document_split_across_reads_is_reassembled() {
    let mut frames = JsonFrames::new(1024);

    assert!(frames
        .push(br#"{"cpu_stats":"#)
        .expect("partial")
        .is_empty());
    let documents = frames.push(br#"{"online_cpus":8}}"#).expect("completed");

    assert_eq!(documents.len(), 1);
    assert_eq!(documents[0], br#"{"cpu_stats":{"online_cpus":8}}"#);
}

#[test]
fn a_document_that_never_ends_is_refused_at_the_cap() {
    let mut frames = JsonFrames::new(64);

    let error = frames
        .push(format!(r#"{{"x":"{}"#, "y".repeat(200)).as_bytes())
        .expect_err("should be refused");
    assert_eq!(error, HttpError::TooLarge(64));
}
