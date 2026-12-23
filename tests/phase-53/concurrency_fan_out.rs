//! Phase 53 — `cleanux-concurrency`'s two primitives.
//!
//! `fan_out` is the join-everything half of the thread+mpsc pattern
//! `cleanux_disk::mounts::probe_batch` established; `with_timeout` is that same pattern's
//! abandon-on-deadline half, generalized to one arbitrary call. Both are exercised here purely
//! against `std` — no filesystem, no subprocess — since every real call site's own behavior is
//! covered by that call site's existing tests (this phase changes *how* those results are
//! produced, not what they contain).

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use cleanux_concurrency::{fan_out, with_timeout};

#[test]
fn fan_out_preserves_input_order() {
    let items: Vec<i32> = (0..20).collect();
    // Deliberately sleep longer for earlier items, so a naive "first done, first out" scheme
    // would visibly reorder the results — proving the order comes from the input, not from
    // completion timing.
    let results = fan_out(&items, 8, |item| {
        std::thread::sleep(Duration::from_millis((20 - item) as u64));
        item * 2
    });

    let expected: Vec<i32> = items.iter().map(|item| item * 2).collect();
    assert_eq!(results, expected);
}

#[test]
fn fan_out_matches_serial_computation_across_item_counts() {
    for count in [0usize, 1, 8, 9, 64, 65, 130] {
        let items: Vec<usize> = (0..count).collect();
        let results = fan_out(&items, 64, |item| item.wrapping_mul(7).wrapping_add(3));
        let expected: Vec<usize> = items
            .iter()
            .map(|item| item.wrapping_mul(7).wrapping_add(3))
            .collect();
        assert_eq!(results, expected, "mismatch at item count {count}");
    }
}

#[test]
fn fan_out_actually_runs_concurrently() {
    // Ten items that each sleep 100ms: run one after another that is at least 1s; run
    // concurrently (max_concurrent=10) it should complete in well under that.
    let items = [(); 10];
    let start = std::time::Instant::now();
    fan_out(&items, 10, |()| {
        std::thread::sleep(Duration::from_millis(100));
    });
    assert!(
        start.elapsed() < Duration::from_millis(600),
        "10x100ms items took {:?} — looks serial, not concurrent",
        start.elapsed()
    );
}

#[test]
fn fan_out_chunks_when_more_items_than_max_concurrent() {
    // A concurrency limit of 1 forces every item into its own batch — this is really just
    // asserting that chunking doesn't corrupt ordering or drop items at a batch boundary.
    let items: Vec<i32> = (0..7).collect();
    let results = fan_out(&items, 1, |item| item + 100);
    assert_eq!(results, vec![100, 101, 102, 103, 104, 105, 106]);
}

#[test]
fn fan_out_zero_max_concurrent_still_makes_progress() {
    let items = vec![1, 2, 3];
    let results = fan_out(&items, 0, |item| item * 10);
    assert_eq!(results, vec![10, 20, 30]);
}

#[test]
fn fan_out_empty_input_returns_empty() {
    let items: Vec<i32> = Vec::new();
    let results = fan_out(&items, 8, |item| item * 2);
    assert!(results.is_empty());
}

#[test]
#[should_panic(expected = "worker blew up")]
fn fan_out_propagates_a_panicking_worker() {
    let items = vec![1, 2, 3];
    fan_out(&items, 8, |item| {
        if *item == 2 {
            panic!("worker blew up");
        }
        *item
    });
}

#[test]
fn fan_out_every_item_is_actually_visited() {
    // Guards against an off-by-one in the chunking loop silently skipping the tail of a batch.
    let visited = Arc::new(AtomicUsize::new(0));
    let items: Vec<i32> = (0..50).collect();
    let counter = Arc::clone(&visited);
    let _results = fan_out(&items, 8, move |item| {
        counter.fetch_add(1, Ordering::SeqCst);
        *item
    });
    assert_eq!(visited.load(Ordering::SeqCst), 50);
}

#[test]
fn with_timeout_returns_some_for_a_fast_call() {
    let result = with_timeout(Duration::from_millis(500), || 42);
    assert_eq!(result, Some(42));
}

#[test]
fn with_timeout_returns_none_once_the_budget_elapses() {
    let result = with_timeout(Duration::from_millis(50), || {
        std::thread::sleep(Duration::from_secs(5));
        "too slow"
    });
    assert_eq!(result, None);
}

#[test]
fn with_timeout_does_not_block_past_the_budget_to_return() {
    let start = std::time::Instant::now();
    let result = with_timeout(Duration::from_millis(50), || {
        std::thread::sleep(Duration::from_secs(5));
        "irrelevant"
    });
    assert_eq!(result, None);
    assert!(
        start.elapsed() < Duration::from_millis(500),
        "with_timeout waited {:?} past its 50ms budget instead of abandoning the thread",
        start.elapsed()
    );
}
