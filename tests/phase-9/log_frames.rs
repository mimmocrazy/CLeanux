//! Phase 9 — the multiplexed log stream.
//!
//! Docker keeps stdout and stderr apart with an 8-byte header before every piece of output —
//! except when the container has a TTY, where there is no header at all. A viewer that assumes
//! the wrong one either prints control bytes in front of every line or eats the first eight
//! characters of it, and both look like a corrupted log rather than like a bug in the reader.

use cleanux_docker::logs::{LogFrames, LogStream};

/// One multiplexed frame: stream byte, three zeroes, big-endian length, payload.
fn frame(stream: u8, payload: &str) -> Vec<u8> {
    let mut bytes = vec![stream, 0, 0, 0];
    // Test payloads here are short literal strings, always far under u32::MAX — a safe cast,
    // not a truncation this test could ever exercise.
    #[allow(clippy::cast_possible_truncation)]
    let length = payload.len() as u32;
    bytes.extend_from_slice(&length.to_be_bytes());
    bytes.extend_from_slice(payload.as_bytes());
    bytes
}

#[test]
fn stdout_and_stderr_arrive_separately() {
    let mut frames = LogFrames::new(1024);
    let mut bytes = frame(1, "starting up\n");
    bytes.extend(frame(2, "connection refused\n"));

    let chunks = frames.push(&bytes);

    assert_eq!(chunks.len(), 2);
    assert_eq!(chunks[0].stream, LogStream::Stdout);
    assert_eq!(chunks[0].text, "starting up\n");
    assert_eq!(chunks[1].stream, LogStream::Stderr);
    assert_eq!(chunks[1].text, "connection refused\n");
}

#[test]
fn a_frame_split_across_reads_is_reassembled() {
    // Read boundaries have nothing to do with frame boundaries, and a header can land in two
    // pieces.
    let mut frames = LogFrames::new(1024);
    let bytes = frame(1, "hello world");

    assert!(frames.push(&bytes[..3]).is_empty());
    assert!(frames.push(&bytes[3..10]).is_empty());
    let chunks = frames.push(&bytes[10..]);

    assert_eq!(chunks.len(), 1);
    assert_eq!(chunks[0].text, "hello world");
}

#[test]
fn several_frames_in_one_read_all_come_out() {
    let mut frames = LogFrames::new(1024);
    let mut bytes = Vec::new();
    for line in ["one\n", "two\n", "three\n"] {
        bytes.extend(frame(1, line));
    }

    let chunks = frames.push(&bytes);

    assert_eq!(chunks.len(), 3);
    assert_eq!(chunks[2].text, "three\n");
}

#[test]
fn a_tty_stream_is_read_as_plain_text() {
    // A container started with `-t` sends raw bytes. Decoding those as frames would swallow the
    // first eight characters of the first line.
    let mut frames = LogFrames::new(1024);

    let chunks = frames.push(b"plain terminal output\n");

    assert_eq!(chunks.len(), 1);
    assert_eq!(chunks[0].stream, LogStream::Stdout);
    assert_eq!(chunks[0].text, "plain terminal output\n");
}

#[test]
fn a_tty_stream_keeps_arriving_after_the_first_read() {
    let mut frames = LogFrames::new(1024);

    frames.push(b"first line\n");
    let chunks = frames.push(b"second line\n");

    assert_eq!(chunks.len(), 1);
    assert_eq!(chunks[0].text, "second line\n");
}

#[test]
fn an_over_long_frame_is_reported_rather_than_allocated_for() {
    // The length is a number the daemon wrote. A viewer that allocates whatever it is told to
    // is one malformed header away from taking the machine down.
    let mut frames = LogFrames::new(64);
    let mut bytes = vec![1u8, 0, 0, 0];
    bytes.extend_from_slice(&u32::MAX.to_be_bytes());

    let chunks = frames.push(&bytes);

    assert_eq!(chunks.len(), 1);
    assert!(
        chunks[0].text.contains("skipped"),
        "the user should be told a frame was dropped, not shown a gap: {:?}",
        chunks[0].text
    );
}

#[test]
fn output_that_is_not_valid_utf8_still_renders() {
    // A process can write any bytes it likes. Losing the whole line to one bad byte would hide
    // the rest of it.
    let mut frames = LogFrames::new(1024);
    let mut bytes = vec![1u8, 0, 0, 0, 0, 0, 0, 4];
    bytes.extend_from_slice(&[b'a', 0xff, b'b', b'\n']);

    let chunks = frames.push(&bytes);

    assert_eq!(chunks.len(), 1);
    assert!(chunks[0].text.starts_with('a'));
    assert!(chunks[0].text.ends_with("b\n"));
}

#[test]
fn nothing_is_emitted_before_a_frame_is_complete() {
    let mut frames = LogFrames::new(1024);

    assert!(frames.push(&frame(1, "partial")[..6]).is_empty());
}
