//! Identifying which processes hold a given set of socket inodes — read-only, `/proc` only.

use cleanux_protocol::{ActionResult, Response, PROC_NET_TABLES};

#[cfg(test)]
#[path = "../../../../tests/phase-7/helper_identify.rs"]
mod helper_identify;

#[cfg(test)]
#[path = "../../../../tests/phase-63/helper_socket_owner_name.rs"]
mod helper_socket_owner_name;

pub(crate) fn identify_sockets(inodes: Vec<u64>) -> Response {
    let requested = inodes.len();

    let (live, tables_truncated) =
        match live_socket_inodes(PROC_NET_TABLES, cleanux_protocol::MAX_PROC_NET_TABLE_BYTES) {
            Ok(live) => live,
            Err(reason) => {
                crate::audit(&format!("FAILED {reason}"));
                return Response::Failed { reason };
            }
        };

    // Only inodes that are live sockets *right now*. An inode the caller made up, or one
    // that belonged to a socket which has since closed, simply is not in this set.
    let wanted: std::collections::BTreeSet<u64> = inodes
        .into_iter()
        .filter(|inode| live.contains(inode))
        .collect();

    crate::audit(&format!(
        "IDENTIFYING {requested} inode(s), {} of which are live sockets",
        wanted.len()
    ));

    let (holders, walk_truncated) = if wanted.is_empty() {
        (Vec::new(), false)
    } else {
        walk_fds_for(
            std::path::Path::new("/proc"),
            &wanted,
            cleanux_protocol::MAX_SOCKET_HOLDERS,
            cleanux_protocol::MAX_FDS_PER_PROCESS,
            std::time::Instant::now() + cleanux_protocol::IDENTIFY_SOCKETS_DEADLINE,
        )
    };
    let truncated = tables_truncated || walk_truncated;

    crate::audit(&format!(
        "IDENTIFIED {} holder(s) across {} inode(s){}",
        holders.len(),
        holders
            .iter()
            .map(|h| h.inode)
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        if truncated {
            " (truncated: hit a bound on the table read or the /proc walk)"
        } else {
            ""
        }
    ));

    Response::Ok {
        result: ActionResult::SocketsIdentified {
            requested,
            holders,
            truncated,
        },
    }
}

/// Every inode currently listed in the kernel's socket tables.
///
/// A table that cannot be read is skipped rather than failing the action — a machine without
/// IPv6 has no `/proc/net/tcp6` — but if *none* of them can be read there is no live set to
/// check against, and answering with an empty result would look like "nothing holds these"
/// instead of "the check could not run".
///
/// # Why `tables` is a parameter
///
/// So the guard can be tested against captured tables instead of whatever this machine
/// happens to be running. The **only** call site passes the fixed [`PROC_NET_TABLES`]
/// constants; nothing from a request reaches this argument, and there is no variant of
/// [`cleanux_protocol::Action`] carrying a path that could. Read this the way the fixed
/// binary paths elsewhere in this crate are read: caller-supplied data never becomes a path
/// the helper opens.
///
/// # Bound
///
/// Each table is read through a [`std::io::Read::take`] capped at `max_bytes` rather than
/// [`std::fs::read_to_string`], so a pathologically large table (RESEXHAUST-001: a local,
/// unprivileged process opening enough sockets to inflate it) cannot force an unbounded
/// allocation in this root helper. `max_bytes` is a parameter for the same testability reason
/// as `tables`: the only call site passes the fixed
/// [`cleanux_protocol::MAX_PROC_NET_TABLE_BYTES`], never anything caller-supplied. The
/// returned `bool` says whether any table hit that cap — callers OR it into the same
/// `truncated` flag the fd-walk bound already reports, since both mean "this answer may be
/// incomplete," not "this request failed."
fn live_socket_inodes(
    tables: &[&str],
    max_bytes: u64,
) -> Result<(std::collections::BTreeSet<u64>, bool), String> {
    use std::io::Read;

    let mut inodes = std::collections::BTreeSet::new();
    let mut read_any = false;
    let mut truncated = false;

    for table in tables {
        let Ok(file) = std::fs::File::open(table) else {
            continue;
        };
        read_any = true;
        let mut text = String::new();
        if file.take(max_bytes).read_to_string(&mut text).is_err() {
            continue;
        }
        if text.len() as u64 >= max_bytes {
            truncated = true;
        }
        for line in text.lines() {
            if let Some(inode) = proc_net_inode(line) {
                inodes.insert(inode);
            }
        }
    }

    if !read_any {
        return Err("could not read any of the kernel's socket tables".to_string());
    }

    Ok((inodes, truncated))
}

/// The inode column of one `/proc/net/{tcp,tcp6,udp,udp6}` row.
///
/// Reimplemented in three lines rather than by depending on the network crate, for the same
/// reason [`crate::actions::processes::read_start_time`] is: everything linked into this
/// binary runs as root, so the privileged helper stays as small as it can be.
///
/// Column 10 (0-indexed 9) is the inode in all four tables. The header line and any row the
/// kernel wrote only half of fail the parse and yield `None`.
fn proc_net_inode(line: &str) -> Option<u64> {
    line.split_whitespace().nth(9)?.parse().ok()
}

/// Walks `<proc>/*/fd/` and records every process holding one of `wanted`.
///
/// `proc` is a parameter for the same reason, and under the same restriction, as the tables
/// in [`live_socket_inodes`]: the only call site passes the literal `/proc`, and no request
/// field reaches it. `max_holders`, `max_fds_per_process` and `deadline` are parameters for
/// the same testability reason — the only call site passes the fixed
/// [`cleanux_protocol::MAX_SOCKET_HOLDERS`]/[`cleanux_protocol::MAX_FDS_PER_PROCESS`]/
/// [`cleanux_protocol::IDENTIFY_SOCKETS_DEADLINE`], never anything caller-supplied — these
/// bounds exist precisely *because* `/proc`'s size is not something a request field limits
/// (RESEXHAUST-001): an unprivileged local process can inflate its own process/fd count
/// without needing to be the caller at all.
///
/// Returns the holders found and whether the walk stopped early against one of the three
/// bounds rather than because it finished every process.
fn walk_fds_for(
    proc: &std::path::Path,
    wanted: &std::collections::BTreeSet<u64>,
    max_holders: usize,
    max_fds_per_process: usize,
    deadline: std::time::Instant,
) -> (Vec<cleanux_protocol::IdentifiedSocket>, bool) {
    let Ok(entries) = std::fs::read_dir(proc) else {
        return (Vec::new(), false);
    };

    let mut holders = Vec::new();
    let mut truncated = false;

    'outer: for entry in entries.flatten() {
        if holders.len() >= max_holders || std::time::Instant::now() >= deadline {
            truncated = true;
            break;
        }

        let Some(pid) = entry
            .file_name()
            .to_str()
            .and_then(|name| name.parse::<i32>().ok())
        else {
            continue;
        };

        // Read comm and start time *before* the fds, so a process that exits mid-walk drops
        // out here rather than being reported with a name read from its successor.
        let Some((comm, start_time)) = read_comm_and_start_time(&entry.path()) else {
            continue;
        };

        let Ok(fds) = std::fs::read_dir(entry.path().join("fd")) else {
            // Gone between the two reads, or a kernel thread with no fd directory.
            continue;
        };

        let mut seen = std::collections::BTreeSet::new();
        for (fd_count, fd) in fds.flatten().enumerate() {
            if fd_count >= max_fds_per_process {
                // Only this one process's remaining fds are skipped, not the whole walk — but
                // the result may now be missing a holder, so it is reported the same way.
                truncated = true;
                break;
            }
            let Ok(target) = std::fs::read_link(fd.path()) else {
                continue;
            };
            let Some(inode) = socket_inode_from_link(&target.to_string_lossy()) else {
                continue;
            };
            // A process can hold one socket on several fds after a dup; that is one holder.
            if wanted.contains(&inode) && seen.insert(inode) {
                if holders.len() >= max_holders {
                    truncated = true;
                    break 'outer;
                }
                holders.push(cleanux_protocol::IdentifiedSocket {
                    inode,
                    pid,
                    comm: comm.clone(),
                    start_time,
                });
            }
        }
    }

    holders.sort_by_key(|holder| (holder.inode, holder.pid));
    (holders, truncated)
}

/// Parses the target of a `/proc/<pid>/fd/<n>` symlink, keeping only sockets.
///
/// Socket fds read back as `socket:[12345]`. Files, pipes, epoll handles and anonymous
/// inodes all yield `None`, which is what keeps this walk to sockets.
fn socket_inode_from_link(target: &str) -> Option<u64> {
    target
        .trim()
        .strip_prefix("socket:[")?
        .strip_suffix(']')?
        .parse()
        .ok()
}

/// Reads `comm` and the start time from one process directory's `stat`.
///
/// `comm` and never `cmdline` — see [`cleanux_protocol::Action::IdentifySockets`]. It comes
/// from `stat` rather than the `comm` file so both facts come from a single read, which is
/// one fewer chance for the process to exit between them.
fn read_comm_and_start_time(proc_pid: &std::path::Path) -> Option<(String, u64)> {
    // Bytes first: a process may name itself with invalid UTF-8, and must not drop out of the
    // answer by doing so.
    let stat = std::fs::read(proc_pid.join("stat")).ok()?;
    let stat = String::from_utf8_lossy(&stat);

    // comm sits in parentheses and may itself contain spaces or parentheses, so it can only
    // be delimited by the first '(' and the *last* ')'.
    let open = stat.find('(')?;
    let close = stat.rfind(')')?;
    if close < open {
        return None;
    }
    let comm = stat[open + 1..close].to_string();

    let after_comm = &stat[close + 1..];
    let start_time = after_comm.split_whitespace().nth(19)?.parse().ok()?;

    Some((comm, start_time))
}
