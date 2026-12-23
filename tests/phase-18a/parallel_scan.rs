//! Phase 18A — the walk reads on several threads, and still answers the same way.
//!
//! Phase 8 pinned *what* the walk reports. These tests pin the property Phase 18A had to buy the
//! speed without losing: that the answer does not depend on which thread got somewhere first.
//!
//! Three of `cleanux-disk`'s six documented rules are order-sensitive — which of two hard links
//! keeps the bytes, which unreadable paths land in the examples list, the order of the skipped
//! mount list. A parallel walk that applied them as it read would produce a different tree on
//! every run, and a size that moves between scans is a size nobody can act on. So the reading
//! threads collect raw facts and a single-threaded fold decides everything else. That split is
//! what is being tested here, from the outside: same tree in, byte-identical result out.
//!
//! Every test builds its own tree under the system temporary directory, per the project's
//! isolation rule. Nothing here reads the real home directory.

use std::path::{Path, PathBuf};

use cleanux_disk::{scan, DiskEntry, Scan, ScanControl, ScanOptions};

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-disk-18a-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn write(path: &Path, bytes: usize) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("parent");
    }
    std::fs::write(path, vec![b'x'; bytes]).expect("write");
}

fn walk(root: &Path) -> Scan {
    scan(root, ScanOptions::default(), &ScanControl::new()).expect("scan")
}

/// A tree wide enough that several reader threads are genuinely working at once, with the
/// order-sensitive cases scattered through it rather than clustered at the top.
fn busy_tree(root: &Path) {
    for branch in 0..24 {
        for depth in 0..3 {
            let dir = root.join(format!("branch-{branch}/level-{depth}"));
            for file in 0..8 {
                write(&dir.join(format!("f-{file}.bin")), 100 + branch * 7 + file);
            }
        }
    }

    // Hard links reachable from two different branches, so which one keeps the bytes is decided
    // by traversal order and nothing else.
    let original = root.join("branch-2/shared.bin");
    write(&original, 9_000);
    std::fs::hard_link(&original, root.join("branch-19/also-shared.bin")).expect("hard link");
    std::fs::hard_link(&original, root.join("branch-7/level-1/third.bin")).expect("hard link");
}

/// Walks every node in the same order twice over, so two trees can be compared as a flat list of
/// facts rather than by `assert_eq!` on a struct whose first difference hides the rest.
fn flatten(tree: &DiskEntry) -> Vec<(PathBuf, u64, u64, u64, bool, bool, bool)> {
    let mut out = Vec::new();
    let mut stack = vec![tree];
    while let Some(node) = stack.pop() {
        out.push((
            node.path.clone(),
            node.disk_bytes,
            node.apparent_bytes,
            node.entry_count,
            node.unreadable,
            node.hard_linked,
            node.excluded_from_total,
        ));
        stack.extend(node.children.iter());
    }
    out
}

#[test]
fn two_scans_of_the_same_tree_are_identical() {
    // The whole point of the fold. If this ever fails, a size the user is looking at can change
    // under them without the disk changing, and every number in the tab becomes a guess.
    let root = temp_dir("determinism");
    busy_tree(&root);

    let first = walk(&root);
    let second = walk(&root);
    let third = walk(&root);

    assert_eq!(flatten(&first.tree), flatten(&second.tree));
    assert_eq!(flatten(&second.tree), flatten(&third.tree));
    assert_eq!(first.summary, second.summary);
    assert_eq!(second.summary, third.summary);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn the_same_hard_link_keeps_the_bytes_on_every_run() {
    // Not just "counted once" — Phase 8 already pins that. This is the stronger claim: the *same*
    // path wins each time, so a directory does not swap sizes with its neighbour between scans.
    let root = temp_dir("stable-hard-link");
    busy_tree(&root);

    let winners: Vec<Vec<PathBuf>> = (0..4)
        .map(|_| {
            let mut paths: Vec<PathBuf> = flatten(&walk(&root).tree)
                .into_iter()
                .filter(|(_, disk, _, _, _, hard_linked, excluded)| {
                    *hard_linked && !*excluded && *disk > 0
                })
                .map(|(path, ..)| path)
                .collect();
            paths.sort();
            paths
        })
        .collect();

    for run in &winners[1..] {
        assert_eq!(
            &winners[0], run,
            "the path that keeps a hard link's bytes must not move between scans"
        );
    }

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_wide_tree_adds_up_to_the_same_total_as_its_parts() {
    // Reader threads fill an arena in whatever order they finish. This checks the fold still
    // reassembles it into a tree whose arithmetic closes: no branch counted twice by two threads,
    // none dropped because its slot was written while another thread held the lock.
    let root = temp_dir("wide-total");
    busy_tree(&root);

    let result = walk(&root);

    let children_total: u64 = result.tree.children.iter().map(|c| c.disk_bytes).sum();
    assert!(
        result.tree.disk_bytes >= children_total,
        "the root holds at least what its children hold"
    );
    assert_eq!(result.summary.disk_bytes, result.tree.disk_bytes);
    assert_eq!(result.summary.apparent_bytes, result.tree.apparent_bytes);
    assert_eq!(result.summary.entries_seen, result.tree.entry_count);

    // 24 branches × (3 levels × 8 files + 3 level dirs) + the shared/linked files.
    assert!(
        result.summary.entries_seen >= 24 * (3 * 8 + 3),
        "everything the tree holds was reached: {}",
        result.summary.entries_seen
    );

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_deep_chain_still_walks_on_one_thread_at_a_time() {
    // A chain has no width, so only one reader can ever be busy: the parallel pass degenerates to
    // the sequential one. It must not deadlock waiting for work that will never arrive, and the
    // fold must stay iterative — this is the shape that overflows a recursive walk's stack.
    let root = temp_dir("deep-chain");
    let mut path = root.clone();
    // 1,800 rather than more: two bytes per level against a 4096-byte `PATH_MAX` is the real
    // ceiling here, and depth past the point where a recursive walk would have died proves
    // nothing further.
    for _ in 0..1_800 {
        path = path.join("d");
    }
    std::fs::create_dir_all(&path).expect("deep tree");
    write(&path.join("leaf.bin"), 2_000);

    let result = walk(&root);

    assert!(result.summary.entries_seen >= 1_800);
    assert!(result.summary.disk_bytes >= 2_000);
    assert!(!result.summary.cancelled);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn cancelling_a_parallel_walk_leaves_a_coherent_tree() {
    // Cancellation now has to stop several threads, not one, and they stop at a ragged edge: some
    // branches complete, others were never opened. Whatever survives must still add up, and must
    // still say it is partial rather than offering a short total as a finished one.
    let root = temp_dir("cancel-parallel");
    busy_tree(&root);

    let complete = walk(&root);

    let control = std::sync::Arc::new(ScanControl::new());
    let flag = std::sync::Arc::clone(&control);
    let stopper = std::thread::spawn(move || flag.cancel());
    let result =
        scan(&root, ScanOptions::default(), &control).expect("a partial scan, not an error");
    stopper.join().expect("stopper");

    assert_eq!(
        result.summary.disk_bytes, result.tree.disk_bytes,
        "the summary and the tree must agree even when the walk stopped early"
    );
    assert!(result.summary.disk_bytes <= complete.summary.disk_bytes);
    assert!(result.summary.entries_seen <= complete.summary.entries_seen);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn cancelling_before_the_walk_starts_still_returns_a_labelled_scan() {
    let root = temp_dir("cancel-upfront");
    busy_tree(&root);

    let control = ScanControl::new();
    control.cancel();

    let result = scan(&root, ScanOptions::default(), &control).expect("a partial scan");

    assert!(
        result.summary.cancelled,
        "a partial total must never be presented as a complete one"
    );
    assert_eq!(result.summary.disk_bytes, result.tree.disk_bytes);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn progress_climbs_while_several_threads_read() {
    // The counters are the only thing the reader threads share besides the queue. If they raced,
    // the figure under the progress bar would be wrong in a way nothing else would reveal.
    let root = temp_dir("parallel-progress");
    busy_tree(&root);

    let control = ScanControl::new();
    let result = scan(&root, ScanOptions::default(), &control).expect("scan");
    let (entries, bytes) = control.progress();

    assert!(
        entries >= result.summary.entries_seen,
        "every entry the tree holds was recorded as it was read: {entries} < {}",
        result.summary.entries_seen
    );
    assert!(bytes > 0, "and so were the bytes");

    control.reset();
    assert_eq!(control.progress(), (0, 0));

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn an_unreadable_directory_is_still_reported_from_a_reader_thread() {
    use std::os::unix::fs::PermissionsExt;

    let root = temp_dir("parallel-unreadable");
    busy_tree(&root);
    let locked = root.join("branch-11/locked");
    write(&locked.join("hidden.bin"), 5_000);
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).expect("chmod");

    // Running as root defeats the point: root reads it anyway.
    let readable_anyway = std::fs::read_dir(&locked).is_ok();

    let first = walk(&root);
    let second = walk(&root);

    if !readable_anyway {
        assert!(first.summary.unreadable_count >= 1);
        assert_eq!(
            first.summary.unreadable_count, second.summary.unreadable_count,
            "the count is exact, so it cannot depend on which thread hit the locked directory"
        );
        assert_eq!(
            first.summary.unreadable_examples, second.summary.unreadable_examples,
            "and the examples are a sample chosen in fold order, not in thread order"
        );
    }

    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).ok();
    std::fs::remove_dir_all(&root).ok();
}
