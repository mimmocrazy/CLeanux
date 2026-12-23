//! Reading a container's output without a terminal.
//!
//! `GET /containers/{id}/logs` sends stdout and stderr down one connection, and keeps them
//! apart with an 8-byte header before every piece:
//!
//! ```text
//! byte 0      stream: 0 stdin, 1 stdout, 2 stderr
//! bytes 1-3   zero
//! bytes 4-7   payload length, big-endian u32
//! ```
//!
//! Unless the container was started with a TTY — then there is no framing at all, because a
//! terminal has only one stream, and the bytes arrive raw. Getting that wrong is how log
//! viewers end up printing `\u{1}\0\0\0\0\0\0>` in front of every line, so the decoder detects
//! which shape it is looking at from the first bytes and says so.
//!
//! Nothing here interprets the payload beyond UTF-8: a log line is whatever the process wrote.

use serde::{Deserialize, Serialize};

/// Which of the container's streams a piece of output came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LogStream {
    Stdout,
    Stderr,
    /// The daemon can echo stdin back on an attached connection. It never appears on the logs
    /// endpoint, and it is kept as a case so an unexpected frame is labelled rather than
    /// silently relabelled as stdout.
    Stdin,
}

impl LogStream {
    fn from_byte(byte: u8) -> Option<Self> {
        match byte {
            0 => Some(LogStream::Stdin),
            1 => Some(LogStream::Stdout),
            2 => Some(LogStream::Stderr),
            _ => None,
        }
    }
}

/// One piece of container output, as it arrived.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LogChunk {
    pub stream: LogStream,
    pub text: String,
}

/// How the connection is framed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Framing {
    /// Not decided yet: nothing has arrived.
    Unknown,
    Multiplexed,
    /// A TTY container: raw bytes, all of them stdout as far as anyone can tell.
    Raw,
}

/// Incremental decoder for the log stream.
///
/// Reads and frames have nothing to do with each other: a single read can carry six frames, and
/// an 8-byte header can be split across two of them. Whatever cannot be completed is held until
/// the next push.
#[derive(Debug)]
pub struct LogFrames {
    buffer: Vec<u8>,
    framing: Framing,
    max_frame_bytes: usize,
    /// Raw payload bytes still owed to an oversized frame that was reported rather than
    /// buffered. Header parsing may not resume until this reaches zero — otherwise the tail of
    /// a skipped frame would be misread as a fresh 8-byte header.
    skip_remaining: usize,
}

impl LogFrames {
    /// `max_frame_bytes` bounds a single payload. A container that writes a 500 MB line is
    /// doing something no viewer should try to render, and the header declaring the length is
    /// written by the daemon, not by this process — so it is checked before it is believed.
    #[must_use]
    pub fn new(max_frame_bytes: usize) -> Self {
        Self {
            buffer: Vec::new(),
            framing: Framing::Unknown,
            max_frame_bytes,
            skip_remaining: 0,
        }
    }

    /// Feeds bytes in and gets back every chunk they completed.
    pub fn push(&mut self, data: &[u8]) -> Vec<LogChunk> {
        self.buffer.extend_from_slice(data);

        if self.framing == Framing::Unknown {
            // Eight bytes is enough to tell: a multiplexed header is a known stream byte, three
            // zeroes, and a length that is not absurd. Real log text effectively never looks
            // like that — it would have to start with a control byte followed by three NULs.
            if self.buffer.len() < 8 {
                return Vec::new();
            }
            self.framing = if looks_multiplexed(&self.buffer) {
                Framing::Multiplexed
            } else {
                Framing::Raw
            };
        }

        match self.framing {
            Framing::Raw => self.drain_raw(),
            Framing::Multiplexed => self.drain_frames(),
            Framing::Unknown => Vec::new(),
        }
    }

    /// Decodes as much of the raw buffer as is valid UTF-8, holding back a trailing sequence
    /// that simply hasn't fully arrived yet — the same "wait for the rest" treatment
    /// `drain_frames` gives a header or payload split across two reads. Only a genuinely
    /// invalid byte (not just an incomplete one) falls back to lossy decoding, since no amount
    /// of waiting would fix that.
    fn drain_raw(&mut self) -> Vec<LogChunk> {
        let valid_len = match std::str::from_utf8(&self.buffer) {
            Ok(_) => self.buffer.len(),
            Err(error) => match error.error_len() {
                // An incomplete sequence at the very end: keep it for the next push.
                None => error.valid_up_to(),
                // A genuinely invalid byte sequence: no reason to wait for it to become valid.
                Some(_) => self.buffer.len(),
            },
        };

        if valid_len == 0 {
            return Vec::new();
        }

        let text = if valid_len == self.buffer.len() {
            String::from_utf8_lossy(&self.buffer).into_owned()
        } else {
            // Known-valid prefix: from_utf8 cannot fail here.
            String::from_utf8_lossy(&self.buffer[..valid_len]).into_owned()
        };
        self.buffer.drain(..valid_len);

        if text.is_empty() {
            Vec::new()
        } else {
            vec![LogChunk {
                stream: LogStream::Stdout,
                text,
            }]
        }
    }

    fn drain_frames(&mut self) -> Vec<LogChunk> {
        let mut chunks = Vec::new();
        let mut cursor = 0usize;

        loop {
            if self.skip_remaining > 0 {
                let available = self.buffer.len() - cursor;
                if available == 0 {
                    break;
                }
                let discarded = available.min(self.skip_remaining);
                cursor += discarded;
                self.skip_remaining -= discarded;
                if self.skip_remaining > 0 {
                    // The rest of the oversized frame hasn't arrived yet — nothing left to
                    // parse as a header until it does.
                    break;
                }
                // Fully discarded: fall through and try to parse the next header from here.
            }

            if self.buffer.len() < cursor + 8 {
                break;
            }
            let header = &self.buffer[cursor..cursor + 8];
            let Some(stream) = LogStream::from_byte(header[0]) else {
                // The framing was established and now the header is not a header. Treating the
                // rest as text is a guess; dropping the byte and resynchronising is a worse
                // one. Stop and let the connection be re-opened.
                break;
            };
            let length = u32::from_be_bytes([header[4], header[5], header[6], header[7]]) as usize;
            if length > self.max_frame_bytes {
                // A length this process will not allocate for. The frame is reported as what it
                // is rather than silently truncated to something that looks like real output.
                chunks.push(LogChunk {
                    stream,
                    text: format!(
                        "[a {length} byte log frame was skipped: too large to display]\n"
                    ),
                });
                // The payload itself is never buffered — only discarded as it arrives — so an
                // oversized frame never grows `buffer` past the header already read.
                cursor += 8;
                self.skip_remaining = length;
                continue;
            }

            let start = cursor + 8;
            let end = start + length;
            if self.buffer.len() < end {
                break;
            }
            chunks.push(LogChunk {
                stream,
                text: String::from_utf8_lossy(&self.buffer[start..end]).into_owned(),
            });
            cursor = end;
        }

        self.buffer.drain(..cursor);
        chunks
    }
}

/// Whether the first eight bytes are a multiplex header rather than text.
fn looks_multiplexed(buffer: &[u8]) -> bool {
    buffer.len() >= 8
        && LogStream::from_byte(buffer[0]).is_some()
        && buffer[1] == 0
        && buffer[2] == 0
        && buffer[3] == 0
}
