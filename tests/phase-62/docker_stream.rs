use super::{read_stream, Flow, HttpError};
use std::io::Read;
use std::path::Path;

fn failure(input: impl Read, limit: usize) -> HttpError {
    read_stream(Path::new("fixture"), input, limit, &mut |_| {
        panic!("an error response must never reach the live stream")
    })
    .expect_err("a failed request must be reported")
}

#[test]
fn split_error_keeps_the_daemon_message_at_every_boundary() {
    let message = r#"{"message":"Container unavailable"}"#;
    for (framing, body) in [
        (
            format!("Content-Length: {}", message.len()),
            message.to_string(),
        ),
        (
            "Transfer-Encoding: chunked".into(),
            format!("{:x}\r\n{message}\r\n0\r\n\r\n", message.len()),
        ),
        ("Connection: close".into(), message.to_string()),
    ] {
        let response = format!("HTTP/1.1 404 Not Found\r\n{framing}\r\n\r\n{body}");
        for offset in 1..response.len() {
            let (start, end) = response.as_bytes().split_at(offset);
            assert_eq!(
                failure(start.chain(end), 1024),
                HttpError::Malformed("Container unavailable".into()),
                "{framing}, split at {offset}"
            );
        }
    }
}

#[test]
fn incomplete_headers_and_error_documents_are_not_silently_accepted() {
    for response in [
        "HTTP/1.1 404",
        "HTTP/1.1 404 Error\r\nContent-Length: 9\r\n\r\noops",
        "HTTP/1.1 404 Error\r\nTransfer-Encoding: chunked\r\n\r\n4\r\noops\r\n",
    ] {
        assert!(matches!(
            failure(response.as_bytes(), 1024),
            HttpError::Malformed(text) if text.contains("closed") || text.contains("stopped")
        ));
    }
}

#[test]
fn error_documents_obey_the_same_size_limit_as_the_stream() {
    let response = b"HTTP/1.1 500 Error\r\nContent-Length: 5\r\n\r\nerror";
    assert_eq!(failure(&response[..], 4), HttpError::TooLarge(4));
}

#[test]
fn a_successful_stream_can_still_stop_after_the_first_frame() {
    let first = b"HTTP/1.1 200 OK\r\n\r\nfirst";
    let frames = first.as_slice().chain(b"next".as_slice());
    let mut received = Vec::new();
    read_stream(Path::new("fixture"), frames, 1024, &mut |frame| {
        received.extend_from_slice(frame);
        Flow::Stop
    })
    .unwrap();
    assert_eq!(received, b"first");
}
