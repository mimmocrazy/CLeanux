//! Reads snapd's state to find revisions that are installed but no longer active.
//!
//! snapd keeps the previous revision of every snap on disk after an update, indefinitely,
//! and nothing in a stock desktop surfaces that: `snap list` hides old revisions unless
//! `--all` is passed, and even then it never shows what they cost. On a typical machine
//! this is on the order of a gigabyte.
//!
//! # Why this needs no privilege
//!
//! `/run/snapd.socket` is `srw-rw-rw-`: any local user may issue read queries against it.
//! `GET /v2/snaps?select=all` returns every revision with its `status` (`active` for the
//! one in use, `installed` for a revision kept on disk) and its `installed-size` in bytes,
//! which matches the `.snap` file exactly. So the whole scan runs unprivileged, with no
//! subprocess and no column parsing.
//!
//! Only the *removal* needs root, and that goes through `cleanux-helper`, which does not
//! trust anything this crate produced — it re-derives the disabled set from
//! `snap list --all` itself.
//!
//! # Structure
//!
//! [`query_snapd`] is the only function that performs I/O. Everything else is a pure
//! function over a JSON string, so the tests run against captured fixtures and never open
//! the live socket.

use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// snapd's REST socket. World-readable, which is what makes the unprivileged scan possible.
pub const SNAPD_SOCKET_PATH: &str = "/run/snapd.socket";

/// The `snap` command-line binary. Its presence is how we decide whether snapd is a thing
/// on this machine at all — many distributions ship without it.
pub const SNAP_BINARY: &str = "/usr/bin/snap";

/// Upper bound on the bytes read back from the socket.
///
/// snapd is a local daemon and not an attacker, but the same reasoning that bounds the
/// helper's stdin applies here: a response is read into memory, so it gets a ceiling. A
/// machine with a thousand snaps produces well under a megabyte.
pub const MAX_RESPONSE_BYTES: u64 = 8 * 1024 * 1024;

/// How long to wait on the socket before giving up. snapd answers this query from memory.
const SOCKET_TIMEOUT: Duration = Duration::from_secs(10);

/// snapd's marker for the revision currently in use. Anything else is on disk but idle.
const STATUS_ACTIVE: &str = "active";

/// snapd's marker for an ordinary application snap, as opposed to a base/kernel/gadget/os
/// snap or the `snapd` snap itself — see [`parse_installed_snaps`].
const TYPE_APP: &str = "app";

/// One installed revision of one snap.
///
/// snapd models a snap as a set of revisions, at most one of which is active. This is a
/// single element of that set, not a snap.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SnapRevision {
    /// The snap's name, e.g. `firefox`.
    pub name: String,
    /// The revision number as snapd reports it. Usually decimal; sideloaded snaps use the
    /// `x1`, `x2`, … form, which is why this is a string and not an integer.
    pub revision: String,
    /// `name:revision` — the form the protocol and the helper's guard use.
    pub selector: String,
    /// The upstream version string, e.g. `1.92.143`. Cosmetic: two revisions can share one.
    pub version: String,
    /// The channel it was tracked from, e.g. `latest/stable`. May be empty.
    pub channel: String,
    /// Bytes the revision occupies, as snapd reports it.
    ///
    /// This matches the `.snap` file in `/var/lib/snapd/snaps/` exactly. It is not
    /// necessarily what removal frees: see the crate's known limitations — the file may be
    /// hardlinked into snapd's root-only download cache, which snapd prunes on its own
    /// schedule.
    pub size_bytes: u64,
    /// Whether this is the revision snapd currently runs. Exactly one per snap, normally.
    pub is_active: bool,
}

/// snapd's `/v2/snaps` envelope. Only the fields we actually use are declared.
#[derive(Deserialize)]
struct SnapdResponse {
    result: Vec<SnapdSnap>,
}

#[derive(Deserialize)]
struct SnapdSnap {
    name: String,
    revision: String,
    status: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    channel: String,
    #[serde(rename = "installed-size", default)]
    installed_size: u64,
    /// `app`, `base`, `kernel`, `gadget`, `os`, or `snapd`. Only `app` is something a
    /// desktop user can meaningfully uninstall — see [`parse_installed_snaps`].
    #[serde(rename = "type", default)]
    r#type: String,
}

/// Deserializes a `GET /v2/snaps?select=all` body into snapd's raw per-revision records.
///
/// The one place both [`parse_snapd_snaps`] and [`parse_installed_snaps`] touch JSON, so the
/// "unreadable reply" error is worded once. A body that is not the shape snapd documents is
/// an error, never a panic and never a silently empty list — an empty list means "nothing
/// installed", and conflating the two would make a parse failure look like a clean machine.
fn parse_snapd_response(json: &str) -> Result<Vec<SnapdSnap>, String> {
    let parsed: SnapdResponse = serde_json::from_str(json)
        .map_err(|error| format!("snapd returned something unreadable: {error}"))?;
    Ok(parsed.result)
}

/// Parses a `GET /v2/snaps?select=all` body into one entry per installed revision.
///
/// Pure, so the tests drive it from captured fixtures.
///
/// # Errors
///
/// Returns an error if `json` does not deserialize into the response shape snapd documents.
pub fn parse_snapd_snaps(json: &str) -> Result<Vec<SnapRevision>, String> {
    Ok(parse_snapd_response(json)?
        .into_iter()
        .map(|snap| SnapRevision {
            selector: format!("{}:{}", snap.name, snap.revision),
            name: snap.name,
            revision: snap.revision,
            version: snap.version,
            channel: snap.channel,
            size_bytes: snap.installed_size,
            is_active: snap.status == STATUS_ACTIVE,
        })
        .collect())
}

/// One installed, currently-active application snap — what the unified uninstaller offers.
///
/// Deliberately narrower than [`SnapRevision`]: an inactive revision is Phase 4's own
/// cleanup target, not something to uninstall, and a base/kernel/gadget/os/`snapd` snap is
/// not an "app" a desktop user installed and can meaningfully remove this way.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct InstalledSnap {
    /// The snap's name, e.g. `firefox`. What `snap remove` takes.
    pub name: String,
    /// The upstream version string, e.g. `1.92.144`.
    pub version: String,
    /// Bytes the active revision occupies, as snapd reports it.
    pub size_bytes: u64,
}

/// Parses a `GET /v2/snaps?select=all` body into the snaps a user could reasonably uninstall.
///
/// Filtered to `status == "active" && type == "app"`. Per-snap `type` re-verification is
/// deliberately not repeated by the privileged helper on removal — snapd itself refuses to
/// remove its own `core`/kernel/gadget/os/`snapd` snaps outside dedicated admin flows, which
/// is the backstop for the case this filter was bypassed or the app's scan went stale.
///
/// # Errors
///
/// Returns an error under the same conditions as [`parse_snapd_snaps`].
pub fn parse_installed_snaps(json: &str) -> Result<Vec<InstalledSnap>, String> {
    Ok(parse_snapd_response(json)?
        .into_iter()
        .filter(|snap| snap.status == STATUS_ACTIVE && snap.r#type == TYPE_APP)
        .map(|snap| InstalledSnap {
            name: snap.name,
            version: snap.version,
            size_bytes: snap.installed_size,
        })
        .collect())
}

/// The revisions that are on disk but not in use — what Phase 4 offers to remove.
///
/// Deliberately expressed as "not active" rather than "status == installed": if snapd ever
/// grows a third state, a revision in it is not something this project should propose
/// deleting on the strength of a name it has never seen.
#[must_use]
pub fn disabled_revisions(all: &[SnapRevision]) -> Vec<SnapRevision> {
    all.iter()
        .filter(|revision| !revision.is_active)
        .cloned()
        .collect()
}

/// Total bytes held by a set of revisions.
///
/// Saturating: a corrupt size field should not make the reported total wrap around.
#[must_use]
pub fn total_size(revisions: &[SnapRevision]) -> u64 {
    revisions.iter().fold(0u64, |sum, revision| {
        sum.saturating_add(revision.size_bytes)
    })
}

/// Issues `GET /v2/snaps?select=all` against snapd's socket and returns the response body.
///
/// The only I/O in this crate. snapd speaks HTTP/1.1 over a Unix socket, and the request
/// is four fixed lines with no caller-controlled bytes in it, so no HTTP client crate is
/// pulled in for it.
///
/// # Errors
///
/// Returns an error if the socket cannot be connected to or configured, if the request or
/// response cannot be read, or if [`split_http_body`] rejects the response body.
pub fn query_snapd(socket: &Path) -> Result<String, String> {
    let mut stream = UnixStream::connect(socket)
        .map_err(|error| format!("cannot reach snapd at {}: {error}", socket.display()))?;

    stream
        .set_read_timeout(Some(SOCKET_TIMEOUT))
        .and_then(|()| stream.set_write_timeout(Some(SOCKET_TIMEOUT)))
        .map_err(|error| format!("cannot configure the snapd socket: {error}"))?;

    // Fixed request. Nothing here is derived from anything the user typed.
    stream
        .write_all(b"GET /v2/snaps?select=all HTTP/1.1\r\nHost: localhost\r\nAccept: application/json\r\nConnection: close\r\n\r\n")
        .map_err(|error| format!("cannot talk to snapd: {error}"))?;

    let mut raw = String::new();
    stream
        .take(MAX_RESPONSE_BYTES)
        .read_to_string(&mut raw)
        .map_err(|error| format!("cannot read snapd's reply: {error}"))?;

    split_http_body(&raw)
}

/// Separates an HTTP response body from its headers, undoing chunked encoding if used.
///
/// snapd answers `Connection: close` with either a plain body or a chunked one depending
/// on version, so both are handled. Exposed for testing against captured responses.
///
/// # Errors
///
/// Returns an error if `raw` has no header/body separator, if the status line is not
/// `200`, or if a body declared as chunked cannot be decoded.
pub fn split_http_body(raw: &str) -> Result<String, String> {
    let (headers, body) = raw
        .split_once("\r\n\r\n")
        .ok_or_else(|| "snapd's reply had no header terminator".to_string())?;

    let status_ok = headers
        .lines()
        .next()
        .is_some_and(|line| line.contains(" 200 "));
    if !status_ok {
        let status = headers.lines().next().unwrap_or("(no status line)");
        return Err(format!("snapd refused the query: {status}"));
    }

    let chunked = headers.lines().any(|line| {
        line.to_ascii_lowercase().starts_with("transfer-encoding:")
            && line.to_ascii_lowercase().contains("chunked")
    });

    if chunked {
        decode_chunked(body)
    } else {
        Ok(body.to_string())
    }
}

/// Reassembles a chunked HTTP body. Stops at the terminating zero-length chunk.
///
/// Decoding is done over bytes and converted back to text once, at the end. The obvious
/// version — slicing the `&str` at `size` — panics whenever a chunk's declared byte size does
/// not land on a UTF-8 character boundary in the payload that follows it (a size of `1` in
/// front of a two-byte character is enough to trigger it), because that size is a number snapd
/// chose and has no reason to respect character boundaries. snap summaries and publisher names
/// are full of non-ASCII, so a size that disagrees with the bytes after it is not a malformed
/// reply, just an ordinary one this decoder has to survive without crashing. Reassembling the
/// bytes first cannot hit it: the panic came from indexing into a `&str`, and nothing here does
/// that — the index is only ever applied to a `&[u8]`.
fn decode_chunked(body: &str) -> Result<String, String> {
    let mut rest: &[u8] = body.as_bytes();
    let mut out: Vec<u8> = Vec::new();

    loop {
        let line_end =
            find_crlf(rest).ok_or_else(|| "snapd's chunked reply ended mid-header".to_string())?;
        let size_line = std::str::from_utf8(&rest[..line_end])
            .map_err(|_| "snapd sent a chunk size that is not text".to_string())?;
        // A chunk size may carry extensions after a semicolon; snapd does not send them,
        // but ignoring them costs one line and avoids a spurious parse error.
        let size_token = size_line.split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(size_token, 16)
            .map_err(|_| format!("snapd sent an unreadable chunk size: {size_token:?}"))?;

        let remainder = &rest[line_end + 2..];
        if size == 0 {
            return String::from_utf8(out)
                .map_err(|_| "snapd's reply was not valid UTF-8".to_string());
        }
        if remainder.len() < size {
            return Err("snapd's chunked reply was truncated".to_string());
        }
        out.extend_from_slice(&remainder[..size]);
        rest = &remainder[size..];
        rest = rest.strip_prefix(b"\r\n").unwrap_or(rest);
    }
}

/// The offset of the next CRLF, or `None` if the slice does not contain one.
fn find_crlf(buffer: &[u8]) -> Option<usize> {
    buffer.windows(2).position(|window| window == b"\r\n")
}

/// Whether snap is installed on this machine.
///
/// Phase 4's graceful-degradation rule: the UI shows "not installed" rather than failing,
/// so this must be a plain question with a plain answer and no error path.
#[must_use]
pub fn snap_available() -> bool {
    binary_available(Path::new(SNAP_BINARY))
}

/// Whether a given binary path exists as a regular file. Split out so the tests can point at
/// a temp directory instead of asserting things about the machine running them. `is_file`
/// rather than `exists` on purpose: a directory left behind at the expected path is not a
/// binary, and must not read as one being available.
#[must_use]
pub fn binary_available(path: &Path) -> bool {
    path.is_file()
}
