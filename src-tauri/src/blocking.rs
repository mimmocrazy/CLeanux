//! Keeping work off the thread that draws the window.
//!
//! A `#[tauri::command]` that is not `async` runs **on the main thread**, and on Linux the main
//! thread is the GTK/WebKitGTK event loop. Anything that reads a file, opens a socket, spawns a
//! process or waits for a polkit dialog therefore stops the window from repainting for as long
//! as it takes — which is what made GNOME offer "Force Quit / Wait" when the Disk tab was opened
//! on a machine with an unreachable network mount.
//!
//! So every command that can take longer than a memory read is `async` and does its work here.
//! [`tauri::async_runtime::spawn_blocking`] hands the closure to a pool that exists for exactly
//! this, which keeps the blocking call off the main thread *and* off the async runtime's worker
//! threads — the latter matters because a `pkexec` prompt can sit there for a minute, and the
//! runtime has only as many workers as the machine has cores.
//!
//! The rule this module serves is enforced by `tests/phase-20/no_blocking_commands.rs`: a new
//! command that is neither `async` nor on the instant allowlist turns the suite red.

/// What the user is told when a worker thread does not come back.
///
/// The only way to get here is a panic inside the closure (or a runtime shutting down mid-call).
/// It is deliberately not silent: returning a default would report "nothing found" for a
/// question that was never actually answered.
const LOST: &str = "That operation stopped unexpectedly and was not completed.";

/// Runs a fallible piece of blocking work off the main thread.
///
/// The join failure is flattened into the command's own error type, so a panicking worker reads
/// as a failed operation rather than a resolved promise carrying nothing.
pub async fn try_blocking<T, F>(work: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    match tauri::async_runtime::spawn_blocking(work).await {
        Ok(result) => result,
        Err(_) => Err(LOST.to_string()),
    }
}

/// Runs an infallible piece of blocking work off the main thread.
///
/// `lost` is what the command reports if the worker never comes back. Every caller passes an
/// answer that is honest about knowing nothing — an empty list, a "not available" — never one
/// that invents a reassuring result.
pub async fn blocking_or<T, F>(lost: T, work: F) -> T
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .unwrap_or(lost)
}
