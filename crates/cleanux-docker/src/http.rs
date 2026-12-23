//! Just enough HTTP/1.1 to talk to a daemon that is already on this machine.
//!
//! The Docker engine speaks HTTP over a UNIX socket. That is the whole protocol requirement of
//! this phase: a handful of GETs, three POSTs, two DELETEs, and two long-lived streams. Pulling
//! a full async HTTP stack in for that would add a large dependency surface to a binary whose
//! entire third-party footprint today is serde, libc and Tauri — so the request line and the
//! response parser are written here, and everything that could be a pure function over bytes
//! is one, because that is what makes them testable without a daemon.
//!
//! What this deliberately does **not** implement: HTTP/2, TLS, redirects, compression,
//! authentication, connection reuse, and request pipelining. None of them appear on a local
//! UNIX socket, and each one would be a parser with no test that could exercise it for real.
//!
//! Two limits exist because the daemon is not this process and could be wedged, ancient, or
//! lying: [`MAX_HEAD_BYTES`] bounds the status line and headers, and the caller passes a body
//! cap to every buffered read. A response that exceeds either is an error, never a truncated
//! value handed onwards as if it were complete.

use std::io::{ErrorKind, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::Duration;

#[cfg(test)]
#[path = "../../../tests/phase-62/docker_stream.rs"]
mod stream_tests;

/// The most the status line and all headers may occupy together.
///
/// Docker's own responses run to a few hundred bytes of header. 64 KiB is far past any
/// legitimate answer and still small enough that a daemon spraying header bytes cannot make
/// this process allocate without bound.
pub const MAX_HEAD_BYTES: usize = 64 * 1024;

/// Default cap for a buffered response body.
///
/// `GET /system/df` on a machine with hundreds of images is the largest thing this crate reads,
/// and it is measured in hundreds of kilobytes.
pub const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;

/// How long a single read may block before the daemon is declared unresponsive.
///
/// A hung daemon must not become a hung tab: the socket is not the UI thread, but a command
/// that never returns is indistinguishable from a frozen app.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

/// Read timeout for a streaming connection.
///
/// Stats frames arrive about once a second and logs whenever the container says something, so
/// silence is normal here in a way it is not for a request. This bounds how long the stream
/// waits on a daemon that has stopped talking altogether.
pub const STREAM_TIMEOUT: Duration = Duration::from_secs(60);

/// What went wrong between writing a request and holding a parsed response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HttpError {
    /// The socket file is not there. On a machine without Docker this is the ordinary case,
    /// not a failure, and the UI says so rather than reporting an error.
    SocketMissing(String),
    /// The socket exists and the kernel refused the connection — almost always because the
    /// user is not in the `docker` group.
    PermissionDenied(String),
    /// The socket is there and nothing is listening: the daemon is installed but stopped.
    Refused(String),
    /// Any other I/O failure, including a read that timed out.
    Io(String),
    /// The bytes that came back are not a response this parser can trust.
    Malformed(String),
    /// The response exceeded the cap it was read under. Deliberately distinct from
    /// [`HttpError::Malformed`]: nothing is wrong with the daemon, the answer is simply
    /// bigger than this crate will hold in memory.
    TooLarge(usize),
}

impl std::fmt::Display for HttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HttpError::SocketMissing(path) => write!(f, "no Docker socket at {path}"),
            HttpError::PermissionDenied(path) => {
                write!(f, "permission denied opening {path}")
            }
            HttpError::Refused(path) => write!(f, "nothing is listening on {path}"),
            HttpError::Io(message) => write!(f, "{message}"),
            HttpError::Malformed(message) => write!(f, "unreadable response: {message}"),
            HttpError::TooLarge(limit) => {
                write!(
                    f,
                    "response exceeded the {limit} byte limit and was not read"
                )
            }
        }
    }
}

impl std::error::Error for HttpError {}

impl HttpError {
    /// Turns an I/O failure into the specific case it represents, so the UI can say something
    /// true about it. `EACCES` on this socket has one overwhelmingly likely cause and a
    /// one-line fix; reporting it as a generic I/O error would waste that.
    fn from_io(error: &std::io::Error, socket: &Path) -> Self {
        let path = socket.display().to_string();
        match error.kind() {
            ErrorKind::NotFound => HttpError::SocketMissing(path),
            ErrorKind::PermissionDenied => HttpError::PermissionDenied(path),
            ErrorKind::ConnectionRefused => HttpError::Refused(path),
            _ => HttpError::Io(format!("{path}: {error}")),
        }
    }
}

/// A parsed response: the status, the headers as they arrived, and the decoded body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Response {
    /// Looks a header up case-insensitively, as the RFC requires and as Docker's own
    /// capitalisation (`Api-Version` in some versions, `API-Version` in others) makes
    /// necessary in practice.
    #[must_use]
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }

    /// `true` for 2xx.
    #[must_use]
    pub fn is_success(&self) -> bool {
        (200..300).contains(&self.status)
    }

    /// The daemon's own explanation of a failure.
    ///
    /// Docker answers an error with `{"message": "..."}`. Showing that sentence is the
    /// difference between "could not remove the image" and "image is referenced by a stopped
    /// container", and only one of those tells the user what to do next.
    #[must_use]
    pub fn error_message(&self) -> String {
        if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&self.body) {
            if let Some(message) = value.get("message").and_then(|m| m.as_str()) {
                if !message.trim().is_empty() {
                    return message.trim().to_string();
                }
            }
        }
        let text = String::from_utf8_lossy(&self.body);
        let text = text.trim();
        if text.is_empty() {
            format!("the daemon answered HTTP {}", self.status)
        } else {
            format!("HTTP {}: {}", self.status, text)
        }
    }
}

/// The status line and headers, and how many bytes of the buffer they occupied.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    /// Offset of the first body byte within the buffer the head was parsed from.
    pub body_offset: usize,
}

impl Head {
    #[must_use]
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }

    /// `true` when the body arrives in chunks rather than with a declared length.
    ///
    /// Docker uses chunked framing for anything it cannot size up front, which includes every
    /// stream and, depending on the endpoint and version, some ordinary responses too.
    #[must_use]
    pub fn is_chunked(&self) -> bool {
        self.header("transfer-encoding")
            .is_some_and(|value| value.to_ascii_lowercase().contains("chunked"))
    }

    /// The declared body length, when there is one.
    #[must_use]
    pub fn content_length(&self) -> Option<usize> {
        self.header("content-length")
            .and_then(|value| value.trim().parse::<usize>().ok())
    }
}

/// Parses a status line and headers out of the front of a buffer.
///
/// Returns `Ok(None)` when the head is not complete yet — the caller reads more and asks
/// again. That is the whole reason this is separate from reading: a streaming connection has
/// to find where the head ends without waiting for a body that never ends.
///
/// # Errors
///
/// Returns [`HttpError::Malformed`] if the buffered head exceeds [`MAX_HEAD_BYTES`] without
/// ending, is not valid UTF-8, or does not parse as an HTTP/1.x status line followed by
/// `name: value` headers.
pub fn parse_head(buffer: &[u8]) -> Result<Option<Head>, HttpError> {
    let Some(end) = find_head_end(buffer) else {
        if buffer.len() > MAX_HEAD_BYTES {
            return Err(HttpError::Malformed(
                "headers did not end within the size limit".into(),
            ));
        }
        return Ok(None);
    };

    let head = std::str::from_utf8(&buffer[..end])
        .map_err(|_| HttpError::Malformed("headers are not valid UTF-8".into()))?;
    let mut lines = head.split("\r\n");

    let status_line = lines
        .next()
        .ok_or_else(|| HttpError::Malformed("no status line".into()))?;
    let mut parts = status_line.splitn(3, ' ');
    let version = parts
        .next()
        .ok_or_else(|| HttpError::Malformed("no HTTP version".into()))?;
    if !version.starts_with("HTTP/1.") {
        return Err(HttpError::Malformed(format!(
            "not an HTTP/1.x response: {status_line}"
        )));
    }
    let status = parts
        .next()
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| HttpError::Malformed(format!("no status code in {status_line:?}")))?;

    let mut headers = Vec::new();
    for line in lines {
        if line.is_empty() {
            continue;
        }
        // A header with no colon is not a header. Skipping it silently would let a daemon
        // hide a field; refusing the whole response is the honest reading.
        let Some((name, value)) = line.split_once(':') else {
            return Err(HttpError::Malformed(format!(
                "header without a colon: {line:?}"
            )));
        };
        headers.push((name.trim().to_string(), value.trim().to_string()));
    }

    Ok(Some(Head {
        status,
        headers,
        body_offset: end + 4,
    }))
}

/// Finds the CRLFCRLF that ends the head.
fn find_head_end(buffer: &[u8]) -> Option<usize> {
    buffer.windows(4).position(|window| window == b"\r\n\r\n")
}

/// Decodes a complete chunked body.
///
/// Returns the decoded bytes and whether the terminating zero-length chunk was present. A body
/// that stops mid-stream decodes to what did arrive and reports `false`, because the caller
/// needs to know it is looking at part of an answer.
///
/// # Errors
///
/// Returns [`HttpError::Malformed`] if a chunk size line is missing, unbounded, or not
/// hexadecimal, or [`HttpError::TooLarge`] if the decoded body would exceed `max_bytes`.
pub fn decode_chunked(body: &[u8], max_bytes: usize) -> Result<(Vec<u8>, bool), HttpError> {
    let mut decoder = ChunkedDecoder::new(max_bytes);
    let bytes = decoder.push(body)?;
    Ok((bytes, decoder.is_complete()))
}

/// Incremental chunked-transfer decoder.
///
/// A stream cannot wait for the end of the body to start decoding, and the chunk boundaries
/// have nothing to do with the read boundaries: one read can carry three chunks, and a chunk
/// header can be split across two reads. The decoder therefore keeps whatever it could not
/// finish and picks it up on the next push.
///
/// `max_bytes` bounds **one push and whatever is held back waiting for more**, not the
/// lifetime of the connection. A stats stream stays open for hours and hands every frame
/// straight to its callback; a running total across all of them would eventually trip the cap
/// on a healthy stream, which is a bug dressed as a safety limit. For the one-shot
/// [`decode_chunked`] the whole body arrives in a single push, so the bound is the body.
#[derive(Debug)]
pub struct ChunkedDecoder {
    buffer: Vec<u8>,
    complete: bool,
    max_bytes: usize,
}

impl ChunkedDecoder {
    #[must_use]
    pub fn new(max_bytes: usize) -> Self {
        Self {
            buffer: Vec::new(),
            complete: false,
            max_bytes,
        }
    }

    /// `true` once the terminating zero-length chunk has been seen.
    #[must_use]
    pub fn is_complete(&self) -> bool {
        self.complete
    }

    /// Feeds raw bytes in and gets whatever complete chunks they finished out.
    ///
    /// # Errors
    ///
    /// Returns [`HttpError::Malformed`] if a chunk size line is missing, unbounded, or not
    /// hexadecimal, or [`HttpError::TooLarge`] if this push, or what is buffered waiting for
    /// more, would exceed `max_bytes`.
    pub fn push(&mut self, data: &[u8]) -> Result<Vec<u8>, HttpError> {
        if self.complete {
            return Ok(Vec::new());
        }
        self.buffer.extend_from_slice(data);

        let mut decoded = Vec::new();
        let mut cursor = 0usize;

        loop {
            let Some(line_end) = find_crlf(&self.buffer[cursor..]) else {
                // No complete size line yet. A size line is a handful of hex digits, so an
                // unbounded one means the far end is not speaking chunked at all.
                if self.buffer.len() - cursor > MAX_HEAD_BYTES {
                    return Err(HttpError::Malformed("chunk size line never ended".into()));
                }
                break;
            };
            let line_end = cursor + line_end;

            let size_line = std::str::from_utf8(&self.buffer[cursor..line_end])
                .map_err(|_| HttpError::Malformed("chunk size is not valid UTF-8".into()))?;
            // Chunk extensions (`1a;name=value`) are legal and Docker does not use them, but
            // dropping them costs one `split` and removes a way to be surprised.
            let size_text = size_line.split(';').next().unwrap_or("").trim();
            let size = usize::from_str_radix(size_text, 16).map_err(|_| {
                HttpError::Malformed(format!("chunk size {size_text:?} is not hexadecimal"))
            })?;

            if size == 0 {
                self.complete = true;
                break;
            }

            // Checked against the cap, never added to a running total. A chunk whose data has
            // not all arrived leaves the cursor where it is, so the next push re-parses this
            // same size line — and a check reaches the same verdict twice where an accumulator
            // charges the same bytes twice. That was the bug: a 700 KB chunk arriving in 8 KiB
            // reads was counted about sixty times, and `GET /system/df` on a machine with many
            // images failed as `TooLarge` with nothing oversized in it.
            if size > self.max_bytes || decoded.len().saturating_add(size) > self.max_bytes {
                return Err(HttpError::TooLarge(self.max_bytes));
            }

            let data_start = line_end + 2;
            let data_end = data_start + size;
            // The chunk is not all here yet: leave the cursor where it is and wait.
            if self.buffer.len() < data_end + 2 {
                break;
            }
            decoded.extend_from_slice(&self.buffer[data_start..data_end]);
            cursor = data_end + 2;
        }

        self.buffer.drain(..cursor);
        // Whatever is left is a chunk still arriving. It needs its own bound: a peer that
        // sends a size line and then dribbles bytes forever would otherwise grow this buffer
        // without limit, which is the same denial the cap above exists to prevent.
        if self.buffer.len() > self.max_bytes {
            return Err(HttpError::TooLarge(self.max_bytes));
        }
        Ok(decoded)
    }
}

fn find_crlf(buffer: &[u8]) -> Option<usize> {
    buffer.windows(2).position(|window| window == b"\r\n")
}

/// Builds a request line, headers and body.
///
/// The path is rejected if it carries a control character. Every identifier that reaches a
/// path is validated by its own module first, so this is the second lock on the same door —
/// and it is the one that guarantees a request cannot be split in two no matter what any
/// caller forgets.
///
/// # Errors
///
/// Returns [`HttpError::Malformed`] if `method` is not all ASCII alphabetic, or if `path` is
/// empty, does not start with `/`, or contains a control character, a space, or a non-ASCII
/// byte.
pub fn build_request(method: &str, path: &str, body: Option<&[u8]>) -> Result<Vec<u8>, HttpError> {
    if method.bytes().any(|b| !b.is_ascii_alphabetic()) {
        return Err(HttpError::Malformed(format!("bad method {method:?}")));
    }
    if path.is_empty() || !path.starts_with('/') {
        return Err(HttpError::Malformed(format!("bad path {path:?}")));
    }
    if path
        .bytes()
        .any(|b| b.is_ascii_control() || b == b' ' || !b.is_ascii())
    {
        return Err(HttpError::Malformed(format!(
            "path contains a character that cannot appear in a request line: {path:?}"
        )));
    }

    let mut request = Vec::new();
    request.extend_from_slice(format!("{method} {path} HTTP/1.1\r\n").as_bytes());
    // The Host header is required by HTTP/1.1 and meaningless over a UNIX socket; the daemon
    // ignores the value. "localhost" is what every other Docker client sends.
    request.extend_from_slice(b"Host: localhost\r\n");
    request.extend_from_slice(b"Accept: application/json\r\n");
    // No keep-alive: one connection per request is a rounding error against a local socket,
    // and connection reuse is a whole class of state bugs this crate does not need.
    request.extend_from_slice(b"Connection: close\r\n");
    if let Some(body) = body {
        request.extend_from_slice(b"Content-Type: application/json\r\n");
        request.extend_from_slice(format!("Content-Length: {}\r\n", body.len()).as_bytes());
    }
    request.extend_from_slice(b"\r\n");
    if let Some(body) = body {
        request.extend_from_slice(body);
    }
    Ok(request)
}

/// Opens the socket, with the timeouts already applied.
fn connect(socket: &Path, timeout: Duration) -> Result<UnixStream, HttpError> {
    let stream = UnixStream::connect(socket).map_err(|error| HttpError::from_io(&error, socket))?;
    stream
        .set_read_timeout(Some(timeout))
        .map_err(|error| HttpError::from_io(&error, socket))?;
    stream
        .set_write_timeout(Some(REQUEST_TIMEOUT))
        .map_err(|error| HttpError::from_io(&error, socket))?;
    Ok(stream)
}

/// Sends one request and reads the whole answer.
///
/// # Errors
///
/// Returns [`HttpError::SocketMissing`], [`HttpError::PermissionDenied`], or
/// [`HttpError::Refused`] if the socket cannot be connected to; [`HttpError::Io`] for any
/// other failure while writing or reading; [`HttpError::Malformed`] if the response is not a
/// valid HTTP/1.x head or its body cannot be decoded; and [`HttpError::TooLarge`] if the
/// response exceeds `max_body`.
pub fn request(
    socket: &Path,
    method: &str,
    path: &str,
    body: Option<&[u8]>,
    max_body: usize,
) -> Result<Response, HttpError> {
    let raw = build_request(method, path, body)?;
    let mut stream = connect(socket, REQUEST_TIMEOUT)?;
    stream
        .write_all(&raw)
        .map_err(|error| HttpError::from_io(&error, socket))?;
    stream
        .flush()
        .map_err(|error| HttpError::from_io(&error, socket))?;

    read_response(socket, stream, max_body)
}

fn read_response(
    socket: &Path,
    mut stream: impl Read,
    max_body: usize,
) -> Result<Response, HttpError> {
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 8192];
    let mut head: Option<Head> = None;

    loop {
        let read = match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(read) => read,
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) => return Err(HttpError::from_io(&error, socket)),
        };
        buffer.extend_from_slice(&chunk[..read]);

        if head.is_none() {
            head = parse_head(&buffer)?;
        }
        if let Some(head) = &head {
            // Stop as soon as the body is provably complete. Without this a `Content-Length`
            // response would sit here until the daemon closed the connection.
            if head.is_chunked() {
                if ends_chunked_body(&buffer[head.body_offset..]) {
                    break;
                }
            } else if let Some(length) = head.content_length() {
                if length > max_body {
                    return Err(HttpError::TooLarge(max_body));
                }
                if buffer.len().saturating_sub(head.body_offset) >= length {
                    break;
                }
            }
        }
        if buffer.len() > max_body.saturating_add(MAX_HEAD_BYTES) {
            return Err(HttpError::TooLarge(max_body));
        }
    }

    let head = match head {
        Some(head) => head,
        None => match parse_head(&buffer)? {
            Some(head) => head,
            None => {
                return Err(HttpError::Malformed(
                    "the connection closed before the headers were complete".into(),
                ))
            }
        },
    };

    let raw_body = &buffer[head.body_offset.min(buffer.len())..];
    let body = if head.is_chunked() {
        let (decoded, complete) = decode_chunked(raw_body, max_body)?;
        if !complete {
            return Err(HttpError::Malformed(
                "the connection closed part-way through a chunked body".into(),
            ));
        }
        decoded
    } else if let Some(length) = head.content_length() {
        if raw_body.len() < length {
            return Err(HttpError::Malformed(format!(
                "body stopped after {} of {} declared bytes",
                raw_body.len(),
                length
            )));
        }
        raw_body[..length].to_vec()
    } else {
        // No length and no chunking: the body is whatever arrived before the close. That is
        // legal HTTP/1.1 and it is what `Connection: close` invites.
        raw_body.to_vec()
    };

    if body.len() > max_body {
        return Err(HttpError::TooLarge(max_body));
    }

    Ok(Response {
        status: head.status,
        headers: head.headers,
        body,
    })
}

/// Cheap check for the terminating chunk, used only to stop reading early.
fn ends_chunked_body(raw_body: &[u8]) -> bool {
    raw_body.ends_with(b"0\r\n\r\n")
}

/// What a stream callback wants to happen next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flow {
    /// Keep reading.
    Continue,
    /// Close the connection and return.
    Stop,
}

/// Opens a streaming connection and hands decoded body bytes to a callback as they arrive.
///
/// This is the one streaming primitive in the crate: both the log stream and the stats stream
/// are built on it, so there is a single place where chunked framing, timeouts and the stop
/// signal are handled, rather than two that can drift apart.
///
/// The callback returning [`Flow::Stop`] closes the connection. A stream that the user has
/// stopped watching must actually end — the daemon is doing work for every open stream.
///
/// # Errors
///
/// Returns [`HttpError::SocketMissing`], [`HttpError::PermissionDenied`], or
/// [`HttpError::Refused`] if the socket cannot be connected to; [`HttpError::Io`] for any
/// other failure while writing or reading; [`HttpError::Malformed`] if the response is not a
/// valid HTTP/1.x head, opens with a non-2xx status, or a chunk cannot be decoded; and
/// [`HttpError::TooLarge`] if a frame exceeds `max_frame_bytes`.
pub fn stream(
    socket: &Path,
    method: &str,
    path: &str,
    max_frame_bytes: usize,
    on_bytes: &mut dyn FnMut(&[u8]) -> Flow,
) -> Result<(), HttpError> {
    let raw = build_request(method, path, None)?;
    let mut connection = connect(socket, STREAM_TIMEOUT)?;
    connection
        .write_all(&raw)
        .map_err(|error| HttpError::from_io(&error, socket))?;
    connection
        .flush()
        .map_err(|error| HttpError::from_io(&error, socket))?;

    read_stream(socket, connection, max_frame_bytes, on_bytes)
}

fn read_stream(
    socket: &Path,
    mut connection: impl Read,
    max_frame_bytes: usize,
    on_bytes: &mut dyn FnMut(&[u8]) -> Flow,
) -> Result<(), HttpError> {
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 8192];
    let mut head: Option<Head> = None;
    let mut decoder: Option<ChunkedDecoder> = None;

    loop {
        let read = match connection.read(&mut chunk) {
            Ok(0) if head.is_none() => {
                return Err(HttpError::Malformed(
                    "the connection closed before the headers were complete".into(),
                ));
            }
            Ok(0) => break,
            Ok(read) => read,
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) => return Err(HttpError::from_io(&error, socket)),
        };

        if head.is_none() {
            buffer.extend_from_slice(&chunk[..read]);
            let Some(parsed) = parse_head(&buffer)? else {
                continue;
            };
            // A stream that starts with a failure status carries an error document, not a
            // stream. Read it as a response so the caller gets the daemon's own sentence.
            if !(200..300).contains(&parsed.status) {
                // Replay the prefix so the bounded reader can finish a fragmented body.
                let full = buffer.as_slice().chain(connection);
                let response = read_response(socket, full, max_frame_bytes)?;
                return Err(HttpError::Malformed(response.error_message()));
            }
            if parsed.is_chunked() {
                decoder = Some(ChunkedDecoder::new(max_frame_bytes));
            }
            let leftover = buffer[parsed.body_offset.min(buffer.len())..].to_vec();
            head = Some(parsed);
            if !leftover.is_empty() && emit(&mut decoder, &leftover, on_bytes)? == Flow::Stop {
                return Ok(());
            }
            continue;
        }

        if emit(&mut decoder, &chunk[..read], on_bytes)? == Flow::Stop {
            return Ok(());
        }
    }

    Ok(())
}

/// Runs raw bytes through the chunked decoder, if there is one, and into the callback.
fn emit(
    decoder: &mut Option<ChunkedDecoder>,
    data: &[u8],
    on_bytes: &mut dyn FnMut(&[u8]) -> Flow,
) -> Result<Flow, HttpError> {
    match decoder {
        Some(decoder) => {
            let bytes = decoder.push(data)?;
            if bytes.is_empty() {
                return Ok(if decoder.is_complete() {
                    Flow::Stop
                } else {
                    Flow::Continue
                });
            }
            Ok(on_bytes(&bytes))
        }
        None => Ok(on_bytes(data)),
    }
}

/// Splits a byte stream into complete JSON documents.
///
/// Docker's stats endpoint sends one JSON object per sample down a single connection, with no
/// separator and no promise about how they line up with chunk or read boundaries. Splitting on
/// newlines happens to work today and would break the first time the daemon pretty-prints, so
/// this tracks brace depth instead — string bodies and escapes included, since a `}` inside a
/// container name is not the end of anything.
#[derive(Debug)]
pub struct JsonFrames {
    buffer: Vec<u8>,
    depth: usize,
    in_string: bool,
    escaped: bool,
    max_bytes: usize,
}

impl JsonFrames {
    #[must_use]
    pub fn new(max_bytes: usize) -> Self {
        Self {
            buffer: Vec::new(),
            depth: 0,
            in_string: false,
            escaped: false,
            max_bytes,
        }
    }

    /// Feeds bytes in and gets back every document they completed.
    ///
    /// # Errors
    ///
    /// Returns [`HttpError::TooLarge`] if the bytes held while assembling one document would
    /// exceed `max_bytes`.
    pub fn push(&mut self, data: &[u8]) -> Result<Vec<Vec<u8>>, HttpError> {
        let mut documents = Vec::new();

        for &byte in data {
            // Whitespace between documents is not part of either one.
            if self.depth == 0 && !self.in_string && byte.is_ascii_whitespace() {
                continue;
            }
            self.buffer.push(byte);
            if self.buffer.len() > self.max_bytes {
                return Err(HttpError::TooLarge(self.max_bytes));
            }

            if self.in_string {
                if self.escaped {
                    self.escaped = false;
                } else if byte == b'\\' {
                    self.escaped = true;
                } else if byte == b'"' {
                    self.in_string = false;
                }
                continue;
            }

            match byte {
                b'"' => self.in_string = true,
                b'{' | b'[' => self.depth += 1,
                b'}' | b']' => {
                    self.depth = self.depth.saturating_sub(1);
                    if self.depth == 0 {
                        documents.push(std::mem::take(&mut self.buffer));
                    }
                }
                _ => {}
            }
        }

        Ok(documents)
    }
}
