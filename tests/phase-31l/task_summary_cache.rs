//! Phase 31L — `cached_task_summary` decouples `task_summary`'s per-process file-read cost
//! from the Home dashboard's poll cadence.
//!
//! `task_summary` itself is untouched (see `tests/phase-31j/task_summary.rs`); this file proves
//! only the caching wrapper — that a call inside the TTL is served from `cache` without touching
//! `source` again, and that a call past the TTL recomputes. The proof is a `ProcSource` wrapper
//! that counts its own `pids()` calls: `task_summary` calls `pids()` exactly once per real
//! invocation and `cached_task_summary` never calls `task_summary` on a cache hit, so the count
//! is a direct, unambiguous witness of how many times the expensive scan actually ran. Runs
//! entirely against the phase-31j fixture directory and synthetic `Instant`s — no real `/proc`,
//! no real sleeping.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use cleanux_procs::source::{IoCounters, MemoryReading, ProcSource, ProcStat};
use cleanux_procs::{cached_task_summary, FixtureSource, TaskSummary};

fn fixture() -> FixtureSource {
    FixtureSource::new(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/phase-31j/fixtures/task-summary")
            .canonicalize()
            .expect("the phase-31j task-summary fixture must exist"),
    )
}

/// Delegates every `ProcSource` method to an inner `FixtureSource`, counting only `pids()`
/// calls — the one call `task_summary` makes exactly once per real scan, and
/// `cached_task_summary` never makes on a cache hit.
struct CountingSource {
    inner: FixtureSource,
    pids_calls: AtomicUsize,
}

impl CountingSource {
    fn new(inner: FixtureSource) -> Self {
        Self {
            inner,
            pids_calls: AtomicUsize::new(0),
        }
    }

    fn calls(&self) -> usize {
        self.pids_calls.load(Ordering::SeqCst)
    }
}

impl ProcSource for CountingSource {
    fn pids(&self) -> Vec<i32> {
        self.pids_calls.fetch_add(1, Ordering::SeqCst);
        self.inner.pids()
    }
    fn stat(&self, pid: i32) -> Option<ProcStat> {
        self.inner.stat(pid)
    }
    fn cgroup(&self, pid: i32) -> Option<String> {
        self.inner.cgroup(pid)
    }
    fn exe(&self, pid: i32) -> Option<PathBuf> {
        self.inner.exe(pid)
    }
    fn cmdline(&self, pid: i32) -> Option<Vec<String>> {
        self.inner.cmdline(pid)
    }
    fn memory(&self, pid: i32) -> Option<MemoryReading> {
        self.inner.memory(pid)
    }
    fn io(&self, pid: i32) -> Option<IoCounters> {
        self.inner.io(pid)
    }
    fn fd_count(&self, pid: i32) -> Option<usize> {
        self.inner.fd_count(pid)
    }
    fn socket_inodes(&self, pid: i32) -> Vec<u64> {
        self.inner.socket_inodes(pid)
    }
}

const TTL: Duration = Duration::from_secs(5);

#[test]
fn an_empty_cache_computes_and_populates_it() {
    let source = CountingSource::new(fixture());
    let mut cache: Option<(Instant, TaskSummary)> = None;

    let summary = cached_task_summary(&source, &mut cache, Instant::now(), TTL);

    assert_eq!(summary.process_count, 5);
    assert_eq!(
        source.calls(),
        1,
        "an empty cache must trigger one real scan"
    );
    assert!(
        cache.is_some(),
        "the cache must be populated after the call"
    );
}

#[test]
fn a_call_within_the_ttl_is_served_from_cache() {
    let source = CountingSource::new(fixture());
    let mut cache: Option<(Instant, TaskSummary)> = None;
    let start = Instant::now();

    let first = cached_task_summary(&source, &mut cache, start, TTL);
    let second = cached_task_summary(&source, &mut cache, start + Duration::from_secs(1), TTL);

    assert_eq!(first, second);
    assert_eq!(
        source.calls(),
        1,
        "a call still inside the TTL must not trigger a second real scan"
    );
}

#[test]
fn a_call_past_the_ttl_recomputes() {
    let source = CountingSource::new(fixture());
    let mut cache: Option<(Instant, TaskSummary)> = None;
    let start = Instant::now();

    let _ = cached_task_summary(&source, &mut cache, start, TTL);
    let _ = cached_task_summary(
        &source,
        &mut cache,
        start + TTL + Duration::from_millis(1),
        TTL,
    );

    assert_eq!(
        source.calls(),
        2,
        "a call past the TTL must trigger a fresh real scan"
    );
}

#[test]
fn a_call_exactly_at_the_ttl_boundary_still_recomputes() {
    // `now.saturating_duration_since(taken_at) < ttl` is the freshness test, so an elapsed
    // time exactly equal to `ttl` fails it — the boundary itself belongs to "stale", not
    // "fresh". This pins that choice down explicitly rather than leaving it to `< ` vs `<=`
    // going unnoticed in a future edit.
    let source = CountingSource::new(fixture());
    let mut cache: Option<(Instant, TaskSummary)> = None;
    let start = Instant::now();

    let _ = cached_task_summary(&source, &mut cache, start, TTL);
    let _ = cached_task_summary(&source, &mut cache, start + TTL, TTL);

    assert_eq!(
        source.calls(),
        2,
        "the TTL boundary itself must count as stale"
    );
}

#[test]
fn expiry_picks_up_a_change_in_the_underlying_source() {
    // Swapping the fixture between the two calls proves the cache is not permanently stuck
    // on its first reading — the second, post-expiry value must be the fresh one.
    let empty_dir = std::env::temp_dir().join(format!(
        "cleanux-phase31l-empty-source-{}",
        std::process::id()
    ));
    std::fs::create_dir_all(&empty_dir).expect("create empty fixture dir");
    let empty_source = CountingSource::new(FixtureSource::new(empty_dir));
    let mut cache: Option<(Instant, TaskSummary)> = None;
    let start = Instant::now();

    let first = cached_task_summary(&empty_source, &mut cache, start, TTL);
    assert_eq!(first.process_count, 0);

    // Same cache, but now queried against the populated fixture past the TTL.
    let populated_source = fixture();
    let second = cached_task_summary(
        &populated_source,
        &mut cache,
        start + TTL + Duration::from_millis(1),
        TTL,
    );

    assert_eq!(
        second.process_count, 5,
        "the expired cache must reflect the new source"
    );
}
