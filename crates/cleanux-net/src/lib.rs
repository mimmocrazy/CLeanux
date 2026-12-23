//! What is listening, what is connected, and who is holding it open.
//!
//! Everything here is a pure function over text the kernel already produced. Reading
//! `/proc/net/{tcp,tcp6,udp,udp6}` is unprivileged and complete — every socket on the
//! machine is in those tables, including the ones belonging to root. What is *not*
//! unprivileged is naming the process: that lives behind `/proc/<pid>/fd/`, which the
//! kernel denies for processes the user does not own.
//!
//! The consequence shapes the whole crate. A socket carries a [`Socket::uid`] read straight
//! from the table, so an unattributed row says "owned by root" rather than "unknown", and
//! [`ScanSummary`] carries the count of what could not be named so the UI can say it out
//! loud instead of quietly listing a subset.
//!
//! - [`parse_proc_net`] — one `/proc/net` table into [`Socket`]s
//! - [`parse_hex_address`] — the little-endian hex addresses those tables use
//! - [`inode_map`] / [`attribute`] — inode → process, from whatever fds the caller could read
//!
//! Nothing here opens a socket, resolves a name, or reaches the network.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

pub mod dev_services;
pub mod iface;
pub mod net_dev;
pub mod services;

pub use dev_services::dev_service;
pub use iface::{classify as classify_iface, primary_interface, IfaceKind};
pub use net_dev::{parse_net_dev, NetDevSampler, NetRate};
pub use services::registered_service;

/// Which `/proc/net` table a row came from.
///
/// The protocol is not inferred from the row: `tcp` and `tcp6` have the same column layout
/// and differ only in address width, so the caller says which file it read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Protocol {
    Tcp,
    Tcp6,
    Udp,
    Udp6,
}

impl Protocol {
    /// The `/proc/net` file this protocol is read from.
    #[must_use]
    pub fn proc_net_file(&self) -> &'static str {
        match self {
            Protocol::Tcp => "tcp",
            Protocol::Tcp6 => "tcp6",
            Protocol::Udp => "udp",
            Protocol::Udp6 => "udp6",
        }
    }

    /// True for the two tables whose addresses are 32 hex characters rather than 8.
    #[must_use]
    pub fn is_v6(&self) -> bool {
        matches!(self, Protocol::Tcp6 | Protocol::Udp6)
    }

    /// The label the UI shows.
    #[must_use]
    pub fn label(&self) -> &'static str {
        match self {
            Protocol::Tcp => "TCP",
            Protocol::Tcp6 => "TCP6",
            Protocol::Udp => "UDP",
            Protocol::Udp6 => "UDP6",
        }
    }
}

/// The connection state, from the `st` column.
///
/// The numbers are the kernel's `TCP_*` constants. UDP reuses the same column: an
/// unconnected UDP socket is reported as `07` (`TCP_CLOSE`), which is why [`SocketState`] is
/// shared rather than split per protocol.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SocketState {
    Established,
    SynSent,
    SynRecv,
    FinWait1,
    FinWait2,
    TimeWait,
    Close,
    CloseWait,
    LastAck,
    Listen,
    Closing,
    /// A state code the kernel produced that this crate does not have a name for. Kept as
    /// the raw value rather than dropped: a row with an unfamiliar state is still a socket
    /// holding a port, and hiding it would be the failure this phase exists to avoid.
    Unknown(u8),
}

impl SocketState {
    /// Maps the hex code in the `st` column.
    #[must_use]
    pub fn from_code(code: u8) -> Self {
        match code {
            0x01 => SocketState::Established,
            0x02 => SocketState::SynSent,
            0x03 => SocketState::SynRecv,
            0x04 => SocketState::FinWait1,
            0x05 => SocketState::FinWait2,
            0x06 => SocketState::TimeWait,
            0x07 => SocketState::Close,
            0x08 => SocketState::CloseWait,
            0x09 => SocketState::LastAck,
            0x0A => SocketState::Listen,
            0x0B => SocketState::Closing,
            other => SocketState::Unknown(other),
        }
    }

    /// The label the UI shows.
    ///
    /// Borrowed for the eleven known states — the common case on every poll — and only
    /// actually allocated for `Unknown`, the one variant whose label is built from data at
    /// runtime.
    #[must_use]
    pub fn label(&self) -> std::borrow::Cow<'static, str> {
        match self {
            SocketState::Established => std::borrow::Cow::Borrowed("established"),
            SocketState::SynSent => std::borrow::Cow::Borrowed("syn-sent"),
            SocketState::SynRecv => std::borrow::Cow::Borrowed("syn-recv"),
            SocketState::FinWait1 => std::borrow::Cow::Borrowed("fin-wait-1"),
            SocketState::FinWait2 => std::borrow::Cow::Borrowed("fin-wait-2"),
            SocketState::TimeWait => std::borrow::Cow::Borrowed("time-wait"),
            SocketState::Close => std::borrow::Cow::Borrowed("closed"),
            SocketState::CloseWait => std::borrow::Cow::Borrowed("close-wait"),
            SocketState::LastAck => std::borrow::Cow::Borrowed("last-ack"),
            SocketState::Listen => std::borrow::Cow::Borrowed("listening"),
            SocketState::Closing => std::borrow::Cow::Borrowed("closing"),
            SocketState::Unknown(code) => std::borrow::Cow::Owned(format!("state {code:#04x}")),
        }
    }

    /// Whether this socket is accepting connections.
    ///
    /// UDP has no listen state, so an unconnected UDP socket — `Close`, with no remote
    /// address — counts too: it is bound to a port and receiving on it, which is what a
    /// user means by "something is listening on 5353".
    #[must_use]
    pub fn is_listening(&self, protocol: Protocol) -> bool {
        match protocol {
            Protocol::Tcp | Protocol::Tcp6 => *self == SocketState::Listen,
            Protocol::Udp | Protocol::Udp6 => true,
        }
    }
}

/// A process holding a socket open.
///
/// `start_time` is what makes a later termination safe against pid reuse — the identification
/// and the kill have to agree on which process they mean.
///
/// `exe` and `cmdline` are both a command line's worth of risk in different amounts. A binary
/// path carries no arguments, so it carries no secrets, and this struct's one caller,
/// `unprivileged_holders()` in `src-tauri/src/network.rs`, only ever populates it for the
/// current user's own, `/proc`-readable processes — the same permission boundary that already
/// gates `readlink("/proc/<pid>/exe")` and socket-fd enumeration governs `cmdline` too, so
/// carrying it here does not open a new access path, only exposes one more field along an
/// existing one (Phase 24D). What this struct still refuses, and always will, is naming
/// **another** user's process this way: the privileged helper's identification path
/// (`IdentifiedHolder`, in `src-tauri/src/network.rs`) stays comm/pid/start_time only, exactly
/// as it was before this phase — cmdline secrecy applies doubly to a process the caller does
/// not own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Holder {
    pub pid: i32,
    pub comm: String,
    pub start_time: u64,
    pub exe: Option<PathBuf>,
    /// The full argv this process was launched with. Empty for a holder named by the
    /// privileged helper (`IdentifiedHolder` carries no such field to copy from) — never a
    /// guess, and never populated for a process this scan could not already read `exe` for.
    pub cmdline: Vec<String>,
}

/// One row of a `/proc/net` table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Socket {
    pub protocol: Protocol,
    pub local: SocketAddr,
    /// `None` when the row carries the all-zero remote address every listening socket has.
    pub remote: Option<SocketAddr>,
    pub state: SocketState,
    /// The owning user, straight from the table's `uid` column.
    ///
    /// This is the column that makes the unprivileged view honest. The process cannot be
    /// named without root, but the *owner* always can, so a row nobody could attribute still
    /// says who it belongs to.
    pub uid: u32,
    /// The login name for `uid`, when the machine's account database knows it.
    ///
    /// Filled in by the caller, not by the parser: `/proc/net` carries a number and nothing
    /// else, and a parser that went off to read `/etc/passwd` would be untestable against a
    /// fixture and would re-read the file once per row. `None` means "not resolved" — the UI
    /// falls back to `uid N`, which is what it showed before this field existed, and never to
    /// a blank.
    pub user: Option<String>,
    pub inode: u64,
    /// Every process found holding this inode. Empty means nobody was found — which after
    /// an unprivileged scan usually means "not permitted to look", not "nobody".
    ///
    /// A `Vec` rather than an `Option` because after `fork` two processes genuinely share
    /// one socket. Naming both is the truth; picking one would be a guess.
    pub holders: Vec<Holder>,
    /// The IANA-registered name for this port, filled in by the caller for a **listening**
    /// socket only — see [`registered_service`]. A registration is a fact about a number, not
    /// about this machine, so the UI names it "registered for X" and never "this is X".
    pub registered_service: Option<String>,
    /// A local-development convention for this port, filled in by the caller for a
    /// **listening** socket only when [`Socket::registered_service`] is `None` — see
    /// [`dev_service`]. This is a guess about a habit, not a registry entry, and the two
    /// fields must never both be set: the UI phrases this one as "commonly used for X", never
    /// "registered for X" and never "this is X".
    pub dev_service: Option<String>,
}

impl Socket {
    /// Whether this socket is bound and accepting, by the rule in
    /// [`SocketState::is_listening`].
    #[must_use]
    pub fn is_listening(&self) -> bool {
        self.remote.is_none() && self.state.is_listening(self.protocol)
    }
}

/// What a scan found, including what it could not see.
///
/// `unattributed` is the number this phase exists for. A dashboard that lists the 35 sockets
/// it could name and says nothing about the other 17 looks complete and is not.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScanSummary {
    pub total: usize,
    pub listening: usize,
    /// Sockets no process could be found for.
    pub unattributed: usize,
    /// Of those, how many belong to a user other than the one running this scan. That is
    /// the part an "Identify" step can fix; anything else is a socket whose holder exited
    /// between the two reads.
    pub unattributed_other_user: usize,
}

impl ScanSummary {
    /// Counts a finished scan.
    #[must_use]
    pub fn of(sockets: &[Socket], current_uid: u32) -> Self {
        let unattributed: Vec<&Socket> = sockets.iter().filter(|s| s.holders.is_empty()).collect();

        Self {
            total: sockets.len(),
            listening: sockets.iter().filter(|s| s.is_listening()).count(),
            unattributed: unattributed.len(),
            unattributed_other_user: unattributed.iter().filter(|s| s.uid != current_uid).count(),
        }
    }
}

/// Parses one `/proc/net` table.
///
/// The header line and any row the kernel wrote only half of are skipped. A malformed row is
/// dropped rather than failing the scan: these files are read without locking, so a row can
/// legitimately be truncated mid-write, and losing the whole table over one of them would be
/// worse than losing the row.
#[must_use]
pub fn parse_proc_net(text: &str, protocol: Protocol) -> Vec<Socket> {
    text.lines()
        .filter_map(|line| parse_row(line, protocol))
        .collect()
}

fn parse_row(line: &str, protocol: Protocol) -> Option<Socket> {
    let fields: Vec<&str> = line.split_whitespace().collect();

    // sl, local, rem, st, tx:rx, tr:when, retrnsmt, uid, timeout, inode.
    if fields.len() < 10 {
        return None;
    }
    // The header line has the right shape but no numbers; this is what rejects it.
    if !fields[0]
        .trim_end_matches(':')
        .bytes()
        .all(|b| b.is_ascii_digit())
    {
        return None;
    }

    let local = parse_hex_address(fields[1], protocol)?;
    let remote = parse_hex_address(fields[2], protocol)?;
    let state = SocketState::from_code(u8::from_str_radix(fields[3], 16).ok()?);
    let uid: u32 = fields[7].parse().ok()?;
    let inode: u64 = fields[9].parse().ok()?;

    Some(Socket {
        protocol,
        local,
        // An all-zero address with port 0 is not a peer, it is the absence of one.
        remote: (!is_unspecified(&remote)).then_some(remote),
        state,
        uid,
        user: None,
        inode,
        holders: Vec::new(),
        registered_service: None,
        dev_service: None,
    })
}

fn is_unspecified(address: &SocketAddr) -> bool {
    address.port() == 0 && address.ip().is_unspecified()
}

/// Parses an `ADDRESS:PORT` field from a `/proc/net` table.
///
/// The addresses are hex, and **little-endian within each 4-byte group**: `0100007F` is
/// `127.0.0.1`, not `1.0.0.127`. IPv6 is four such groups, each swapped independently — so
/// `00000000000000000000000001000000` is `::1`. Getting this wrong does not fail loudly, it
/// silently mislabels every row on the screen, which is why both families have their own
/// fixtures in the tests.
///
/// The port half is plain big-endian hex.
#[must_use]
pub fn parse_hex_address(field: &str, protocol: Protocol) -> Option<SocketAddr> {
    let (address, port) = field.split_once(':')?;

    let expected = if protocol.is_v6() { 32 } else { 8 };
    if address.len() != expected {
        return None;
    }

    let port = u16::from_str_radix(port, 16).ok()?;

    let ip = if protocol.is_v6() {
        let mut bytes = [0u8; 16];
        for (group, chunk) in bytes.chunks_mut(4).enumerate() {
            let word = u32::from_str_radix(&address[group * 8..group * 8 + 8], 16).ok()?;
            chunk.copy_from_slice(&word.to_le_bytes());
        }
        IpAddr::V6(Ipv6Addr::from(bytes))
    } else {
        let word = u32::from_str_radix(address, 16).ok()?;
        IpAddr::V4(Ipv4Addr::from(word.to_le_bytes()))
    };

    Some(SocketAddr::new(ip, port))
}

/// Builds the inode → holders index from whatever fds the caller was able to read.
///
/// The input is deliberately "whatever could be read": an unprivileged caller sees its own
/// processes only, a privileged one sees everything, and this function does not know or care
/// which it was given.
pub fn inode_map<I>(holders: I) -> HashMap<u64, Vec<Holder>>
where
    I: IntoIterator<Item = (Holder, Vec<u64>)>,
{
    let mut map: HashMap<u64, Vec<Holder>> = HashMap::new();

    for (holder, inodes) in holders {
        for inode in inodes {
            let entry = map.entry(inode).or_default();
            // The same process can hold one socket on several fds after a dup; the same
            // inode appearing twice for one pid is not two holders.
            if !entry.iter().any(|existing| existing.pid == holder.pid) {
                entry.push(holder.clone());
            }
        }
    }

    for holders in map.values_mut() {
        holders.sort_by_key(|holder| holder.pid);
    }

    map
}

/// Fills in the holders of each socket, leaving unattributed ones empty.
///
/// Attribution is additive: calling this a second time with the map an elevated identify
/// returned fills the gaps the unprivileged pass left, without disturbing the rows it
/// already named.
pub fn attribute<S: std::hash::BuildHasher>(
    sockets: &mut [Socket],
    map: &HashMap<u64, Vec<Holder>, S>,
) {
    for socket in sockets.iter_mut() {
        let Some(found) = map.get(&socket.inode) else {
            continue;
        };
        for holder in found {
            if !socket.holders.iter().any(|h| h.pid == holder.pid) {
                socket.holders.push(holder.clone());
            }
        }
        socket.holders.sort_by_key(|holder| holder.pid);
    }
}

/// The inodes of the sockets nobody could be found for.
///
/// This is what an "Identify" request carries. It is derived from the scan rather than being
/// "everything", so the elevated call asks about exactly the rows the user can see are
/// missing — and asks for nothing when there is nothing missing.
///
/// Inode `0` is excluded even though it is, technically, unattributed. The kernel writes it
/// into a `/proc/net` row for a socket that never had a file-descriptor owner — commonly a
/// `TIME_WAIT` entry — and that is a real, valid value, not a parse failure. No process can
/// ever hold inode `0`, so asking the privileged helper to identify it cannot succeed; it can
/// only make [`Action::validate`](../cleanux_protocol/enum.Action.html#method.validate) reject
/// the whole request (see `tests/phase-7/identify_guard.rs`). Such sockets stay in
/// [`ScanSummary::of`]'s counts — "no holder" is still true of them — they are just never
/// offered up as something an elevated lookup could fix.
#[must_use]
pub fn unattributed_inodes(sockets: &[Socket]) -> Vec<u64> {
    let mut inodes: Vec<u64> = sockets
        .iter()
        .filter(|socket| socket.holders.is_empty() && socket.inode != 0)
        .map(|socket| socket.inode)
        .collect();
    inodes.sort_unstable();
    inodes.dedup();
    inodes
}

/// Parses the target of a `/proc/<pid>/fd/<n>` symlink, keeping only sockets.
///
/// Socket fds read back as `socket:[12345]`. Everything else — files, pipes, epoll handles,
/// anonymous inodes — is not a socket and yields `None`.
#[must_use]
pub fn socket_inode_from_link(target: &str) -> Option<u64> {
    target
        .trim()
        .strip_prefix("socket:[")?
        .strip_suffix(']')?
        .parse()
        .ok()
}
