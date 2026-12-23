//! Two small thread-based primitives for running independent, bounded work concurrently.
//!
//! Both generalize a pattern this codebase already had one working, tested copy of —
//! `cleanux_disk::mounts::probe_batch` — split into its two separable halves:
//!
//! - [`fan_out`] is the "run N independent things at once, wait for all of them" half. Every
//!   call site in this project reaches for it feeds it a depth-capped local walk or a
//!   fixed-argv subprocess call — bounded by construction, not by a syscall that can wedge —
//!   so joining every thread is correct and simpler than an abandon-on-deadline scheme.
//! - [`with_timeout`] is the "abandon it if it takes too long" half, generalized from a batch
//!   of `statvfs` probes to one arbitrary call — for a call that genuinely can hang forever
//!   with no way to cancel it (a stuck `gsettings`/dconf round trip, for instance).
//!
//! `probe_batch` itself is untouched: it already works, is already tested, and solves a
//! genuinely different problem (abandon a batch, not join one item), so there is no value in
//! rewriting it onto these on its own.

use std::time::Duration;

/// Runs `f` over every item in `items`, at most `max_concurrent` at a time, and returns the
/// results in input order.
///
/// One thread per item within a batch, joined before the next batch starts — so unlike
/// [`with_timeout`], nothing here is ever abandoned: every thread this spawns is waited on,
/// and a panic inside `f` propagates out of this call exactly as a panic in a serial loop
/// would. `max_concurrent` is clamped to at least 1, so a caller that passes `0` still makes
/// forward progress instead of returning nothing.
pub fn fan_out<T, R, F>(items: &[T], max_concurrent: usize, f: F) -> Vec<R>
where
    T: Sync,
    R: Send,
    F: Fn(&T) -> R + Sync,
{
    let max_concurrent = max_concurrent.max(1);
    let mut results = Vec::with_capacity(items.len());

    for batch in items.chunks(max_concurrent) {
        std::thread::scope(|scope| {
            let handles: Vec<_> = batch.iter().map(|item| scope.spawn(|| f(item))).collect();
            for handle in handles {
                results.push(
                    handle
                        .join()
                        .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
                );
            }
        });
    }

    results
}

/// Runs `f` on its own thread and waits up to `budget` for it to finish.
///
/// Returns `None` once `budget` elapses, **abandoning the thread** rather than waiting on it —
/// the same trade `probe_batch` makes for `statvfs`: a call that can genuinely hang forever
/// (a stuck local IPC round trip, a wedged daemon) cannot be cancelled from here, so the only
/// way to honor the deadline is to walk away and let it finish whenever it finishes, unheard.
pub fn with_timeout<T, F>(budget: Duration, f: F) -> Option<T>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    let (sender, receiver) = std::sync::mpsc::channel();

    std::thread::spawn(move || {
        let result = f();
        // The receiver has usually given up by the time a hung call answers. That is the
        // entire point of the deadline, so a closed channel is an outcome, not an error.
        let _ = sender.send(result);
    });

    receiver.recv_timeout(budget).ok()
}
