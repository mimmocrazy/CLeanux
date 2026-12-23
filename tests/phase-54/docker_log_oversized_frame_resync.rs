//! Phase 54, fix 1 — an oversized multiplexed frame must not desync the decoder permanently.
//!
//! Before this phase, `LogFrames::drain_frames` reacted to an over-large declared length by
//! pushing a placeholder and clearing the whole buffer — but the frame's payload bytes were
//! still coming down the socket. Framing stayed `Multiplexed`, so the next `push()` treated
//! whatever tail bytes arrived as a fresh 8-byte header, corrupting every chunk after the
//! oversized one until the viewer was closed and reopened.

use cleanux_docker::logs::{LogFrames, LogStream};

/// One multiplexed frame: stream byte, three zeroes, big-endian length, payload.
fn frame(stream: u8, payload: &[u8]) -> Vec<u8> {
    let mut bytes = vec![stream, 0, 0, 0];
    #[allow(clippy::cast_possible_truncation)]
    let length = payload.len() as u32;
    bytes.extend_from_slice(&length.to_be_bytes());
    bytes.extend_from_slice(payload);
    bytes
}

/// A frame header alone, declaring `length` bytes of payload that this helper does not append —
/// the caller decides how (and whether, and in how many pieces) to send that payload.
fn header_declaring(stream: u8, length: u32) -> Vec<u8> {
    let mut bytes = vec![stream, 0, 0, 0];
    bytes.extend_from_slice(&length.to_be_bytes());
    bytes
}

#[test]
fn an_oversized_frames_payload_arriving_in_the_same_push_resyncs_immediately() {
    let mut frames = LogFrames::new(16);

    let mut bytes = header_declaring(1, 100);
    bytes.extend(std::iter::repeat_n(b'x', 100));
    // A real frame right after the oversized one, in the very same read.
    bytes.extend(frame(2, b"back to normal\n"));

    let chunks = frames.push(&bytes);

    assert_eq!(chunks.len(), 2);
    assert!(chunks[0].text.contains("skipped"));
    assert_eq!(chunks[1].stream, LogStream::Stderr);
    assert_eq!(chunks[1].text, "back to normal\n");
}

#[test]
fn an_oversized_frames_payload_split_across_pushes_carries_skip_remaining_across_the_boundary() {
    let mut frames = LogFrames::new(16);

    let header = header_declaring(1, 100);
    let chunks = frames.push(&header);
    assert_eq!(chunks.len(), 1);
    assert!(chunks[0].text.contains("skipped"));

    // Half the declared payload arrives on its own — nothing should be misread as a header yet.
    let half_payload = vec![b'x'; 50];
    assert!(frames.push(&half_payload).is_empty());

    // The rest of the declared payload, followed immediately by a real frame.
    let mut rest = vec![b'x'; 50];
    rest.extend(frame(1, b"resynced\n"));
    let chunks = frames.push(&rest);

    assert_eq!(chunks.len(), 1);
    assert_eq!(chunks[0].stream, LogStream::Stdout);
    assert_eq!(chunks[0].text, "resynced\n");
}

#[test]
fn an_oversized_frame_followed_by_a_split_header_still_resyncs() {
    let mut frames = LogFrames::new(16);

    let mut bytes = header_declaring(1, 20);
    bytes.extend(vec![b'x'; 20]);
    assert_eq!(frames.push(&bytes).len(), 1);

    // The next real frame's header itself arrives split across two pushes.
    let next = frame(2, b"ok\n");
    assert!(frames.push(&next[..3]).is_empty());
    let chunks = frames.push(&next[3..]);

    assert_eq!(chunks.len(), 1);
    assert_eq!(chunks[0].stream, LogStream::Stderr);
    assert_eq!(chunks[0].text, "ok\n");
}

#[test]
fn an_over_long_frame_is_reported_rather_than_allocated_for() {
    // Regression: the simplest case (header-only, no payload bytes at all) from Phase 9 still
    // behaves the same under the restructured loop.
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
