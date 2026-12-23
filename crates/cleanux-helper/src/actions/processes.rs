//! Terminating a process — but only after proving, via `pidfd`, that it is still the same
//! process the caller saw.

use cleanux_protocol::{ActionResult, Response, Signal};

#[cfg(test)]
#[path = "../../../../tests/phase-63/helper_process_name.rs"]
mod helper_process_name;

/// Sends a signal to a process, but only after proving it is still the same process.
///
/// The caller saw this pid in a list some seconds ago. Pids get recycled, so by now it may
/// belong to something entirely different — and this code runs as root, so signalling the
/// wrong process could take down anything on the machine. Opening a `pidfd` first pins the
/// identity of whatever currently holds `pid` to a file descriptor; re-reading the start
/// time and comparing it with what the caller saw then confirms it is the right process;
/// finally signalling *through the pidfd* rather than by number again means that even if the
/// pid is recycled between the check and the signal, delivery still targets the process the
/// fd was opened against, never whatever now holds that number.
pub(crate) fn terminate(pid: i32, signal: Signal, expected_start_time: u64) -> Response {
    let pidfd = match pidfd_open(pid) {
        Ok(fd) => fd,
        Err(_) => {
            // Already gone, which is the outcome the caller wanted anyway.
            return Response::Failed {
                reason: format!("process {pid} no longer exists"),
            };
        }
    };

    let actual_start_time = match read_start_time(pid) {
        Some(value) => value,
        None => {
            return Response::Failed {
                reason: format!("process {pid} no longer exists"),
            };
        }
    };

    if actual_start_time != expected_start_time {
        return Response::Rejected {
            reason: format!(
                "pid {pid} has been reused: expected start time {expected_start_time}, found {actual_start_time}"
            ),
        };
    }

    match pidfd_send_signal(&pidfd, signal.number()) {
        Ok(()) => Response::Ok {
            result: ActionResult::Signalled { pid },
        },
        Err(error) => Response::Failed {
            reason: format!("could not signal process {pid}: {error}"),
        },
    }
}

/// Opens a stable handle to whatever process currently holds `pid`.
///
/// This is what makes the signal in [`pidfd_send_signal`] immune to pid reuse: a `pidfd`
/// refers to the process itself, not to the number, so it stays valid (or reports the
/// process gone) regardless of what the kernel does with `pid` afterwards.
fn pidfd_open(pid: i32) -> std::io::Result<std::os::fd::OwnedFd> {
    // SAFETY: pidfd_open has no memory-safety preconditions — it takes a pid and flags (0,
    // the only defined value today) and returns either a valid fd or -1/errno. The pid was
    // already validated as >= 2 by Action::validate.
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) };

    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }

    // SAFETY: fd is a valid, open, otherwise-unowned file descriptor returned by the
    // pidfd_open syscall above, which this function exclusively owns from this point on —
    // exactly OwnedFd::from_raw_fd's precondition. Wrapping it here means it closes via Drop
    // on every return path, including the early returns in `terminate`.
    Ok(unsafe { <std::os::fd::OwnedFd as std::os::fd::FromRawFd>::from_raw_fd(fd as i32) })
}

/// Sends `signal` to the process referenced by `pidfd`, not to a pid number.
fn pidfd_send_signal(pidfd: &std::os::fd::OwnedFd, signal: i32) -> std::io::Result<()> {
    use std::os::fd::AsRawFd;

    // SAFETY: pidfd_send_signal has no memory-safety preconditions of its own; the `info`
    // argument is documented to accept NULL (equivalent to a plain kill-style signal with no
    // extra siginfo), and `flags` must currently be 0. `pidfd` is a valid, open descriptor
    // for the lifetime of this call since it is borrowed from an OwnedFd the caller holds.
    let result = unsafe {
        libc::syscall(
            libc::SYS_pidfd_send_signal,
            pidfd.as_raw_fd(),
            signal,
            std::ptr::null_mut::<libc::siginfo_t>(),
            0,
        )
    };

    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

/// Reads field 22 of `/proc/<pid>/stat`, the process start time.
///
/// Deliberately reimplemented here in a few lines rather than depending on the process
/// reading crate: everything linked into this binary runs as root, so the privileged
/// helper stays as small as it can be.
fn read_start_time(pid: i32) -> Option<u64> {
    // Bytes first: a process may name itself with invalid UTF-8, and is no less alive for it.
    let stat = std::fs::read(format!("/proc/{pid}/stat")).ok()?;
    let stat = String::from_utf8_lossy(&stat);

    // comm sits in parentheses and may contain spaces, so fields after it can only be
    // found by scanning past the last closing parenthesis.
    let after_comm = &stat[stat.rfind(')')? + 1..];
    after_comm.split_whitespace().nth(19)?.parse().ok()
}
