//! Phase 52, bug 1 — a raw (TTY) log stream must not corrupt a multi-byte UTF-8 character that
//! a read boundary happens to split.
//!
//! Before this phase, `Framing::Raw` lossy-decoded and cleared the whole buffer on every push,
//! so a read ending mid-character turned valid text into a `�`. The fix holds back an
//! incomplete trailing sequence for the next push — the same "wait for the rest to arrive"
//! treatment `Framing::Multiplexed`'s own frames already get (see `tests/phase-9/log_frames.rs`)
//! — and only falls back to lossy decoding for a byte sequence that is genuinely invalid, not
//! just incomplete.

use cleanux_docker::logs::{LogFrames, LogStream};

#[test]
fn a_multibyte_character_split_across_two_reads_is_not_corrupted() {
    let mut frames = LogFrames::new(1024);

    // Eight-plus ASCII bytes, not shaped like a multiplex header, so this first push settles
    // framing as Raw and is itself fully valid UTF-8 — nothing held back.
    let priming = frames.push(b"priming!");
    assert_eq!(priming.len(), 1);
    assert_eq!(priming[0].text, "priming!");

    // "café " — the 'é' is the two-byte sequence 0xC3 0xA9. Split the read right after the
    // first byte of that sequence.
    let mut full = Vec::new();
    full.extend_from_slice("caf".as_bytes());
    full.extend_from_slice(&[0xC3]); // first byte of 'é', incomplete on its own
    let rest = {
        let mut r = vec![0xA9]; // second byte of 'é'
        r.extend_from_slice(" more\n".as_bytes());
        r
    };

    let first_half = frames.push(&full);
    assert_eq!(
        first_half.len(),
        1,
        "the valid 'caf' prefix should be emitted, not held back with the incomplete tail"
    );
    assert_eq!(first_half[0].text, "caf");
    assert_eq!(first_half[0].stream, LogStream::Stdout);
    assert!(
        !first_half[0].text.contains('\u{FFFD}'),
        "an incomplete trailing sequence must be held, not lossy-decoded into a replacement character: {:?}",
        first_half[0].text
    );

    let second_half = frames.push(&rest);
    assert_eq!(second_half.len(), 1);
    assert_eq!(
        second_half[0].text, "é more\n",
        "the held-back byte must be reunited with the rest of its character"
    );
}

#[test]
fn a_genuinely_invalid_byte_in_a_raw_stream_still_renders_immediately() {
    // Not every bad byte is "incomplete" — some are simply invalid, and waiting for more input
    // would never fix them. Those still fall back to lossy decoding right away, same as before.
    let mut frames = LogFrames::new(1024);
    frames.push(b"priming!");

    let chunks = frames.push(&[b'a', 0xFF, b'b']);

    assert_eq!(chunks.len(), 1);
    assert!(chunks[0].text.starts_with('a'));
    assert!(chunks[0].text.ends_with('b'));
    assert!(chunks[0].text.contains('\u{FFFD}'));
}

#[test]
fn nothing_is_emitted_while_only_an_incomplete_character_is_buffered() {
    let mut frames = LogFrames::new(1024);
    frames.push(b"priming!");

    // The lone first byte of a two-byte sequence: nothing valid to show yet, nothing invalid to
    // give up on either.
    let chunks = frames.push(&[0xC3]);

    assert!(chunks.is_empty());
}
