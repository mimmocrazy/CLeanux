//! Phase 7 — open file descriptors, and the sockets among them.
//!
//! Same distinction as the I/O counters, and it matters for the same reason: `/proc/<pid>/fd`
//! is `EACCES` for processes the caller does not own, so "could not look" and "holds nothing"
//! have to stay separate all the way to the screen.

use std::path::PathBuf;

use cleanux_procs::{FixtureSource, ProcSource};

fn fixture() -> FixtureSource {
    FixtureSource::new(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/phase-7/fixtures/procfs")
            .canonicalize()
            .expect("the phase-7 procfs fixture must exist"),
    )
}

#[test]
fn descriptors_are_counted_for_a_process_we_can_read() {
    // pid 2000 holds two sockets, a log file, an epoll handle and a pipe.
    assert_eq!(fixture().fd_count(2000), Some(5));
}

#[test]
fn a_process_whose_fd_directory_is_denied_reports_none() {
    // pid 1000 is root's cupsd, captured with no `fd` directory — what EACCES looks like.
    assert_eq!(fixture().fd_count(1000), None);
}

#[test]
fn none_and_some_zero_are_different_answers() {
    // The empty case is built here rather than committed, because git does not store an
    // empty directory: a `.gitkeep` inside it would make the count 1 and quietly turn this
    // test into a lie on a fresh clone.
    let root = std::env::temp_dir().join(format!(
        "cleanux-phase7-fd-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    let process = root.join("4000");
    std::fs::create_dir_all(process.join("fd")).expect("temp fixture");
    std::fs::write(
        process.join("stat"),
        "4000 (quiet) S 1 1 1 0 -1 4194560 0 0 0 0 0 0 0 0 20 0 1 0 7000 0 0 0 0 0\n",
    )
    .expect("temp fixture");

    let source = FixtureSource::new(&root);

    assert_eq!(
        source.fd_count(4000),
        Some(0),
        "readable and holding nothing"
    );
    assert_eq!(source.fd_count(1), None, "not readable at all");
    assert_ne!(source.fd_count(4000), source.fd_count(1));

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn only_the_socket_descriptors_are_collected() {
    // The fixture's pid 2000 also holds a regular file, an epoll handle and a pipe. Counting
    // those as sockets would attribute ports to processes that hold none.
    assert_eq!(fixture().socket_inodes(2000), vec![53180, 53181]);
}

#[test]
fn a_forked_child_reports_the_socket_it_shares_with_its_parent() {
    assert_eq!(fixture().socket_inodes(2001), vec![53180]);
}

#[test]
fn a_denied_or_socketless_process_yields_an_empty_list() {
    // The conflation is deliberate and safe: an inode nobody claims stays unattributed and
    // is counted as such, rather than being attributed to the wrong process.
    assert!(fixture().socket_inodes(1000).is_empty(), "denied");
    assert!(fixture().socket_inodes(3000).is_empty(), "no fd directory");
    assert!(fixture().socket_inodes(999_999).is_empty(), "no such pid");
}
