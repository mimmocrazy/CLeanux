//! Phase 63 — the helper deletes package files from a cache and leaves the rest of it alone.
//!
//! Runs against a cache built in a temporary directory, never the system's own.

use super::delete_cached_packages;
use cleanux_protocol::{is_apt_archive_file, ActionResult, Response};

#[test]
fn only_package_files_inside_the_cache_are_deleted() {
    let base = std::env::temp_dir().join(format!("cleanux-phase63-cache-{}", std::process::id()));
    let root = base.join("archives");
    std::fs::create_dir_all(root.join("partial")).unwrap();
    let package = root.join("yelp_49_amd64.deb");
    let lock = root.join("lock");
    let partial = root.join("partial/half_1_amd64.deb");
    let outside = base.join("mine.deb");
    let link = root.join("link.deb");
    for file in [&package, &lock, &partial, &outside] {
        std::fs::write(file, b"12345").unwrap();
    }
    std::os::unix::fs::symlink(&outside, &link).unwrap();

    let response = delete_cached_packages(
        &[
            package.clone(),
            lock.clone(),
            partial.clone(),
            outside.clone(),
            link,
        ],
        root.to_str().unwrap(),
        is_apt_archive_file,
    );
    let left = [&package, &lock, &partial, &outside].map(|file| file.exists());
    std::fs::remove_dir_all(&base).unwrap();

    match response {
        Response::Ok {
            result: ActionResult::Deleted { count, bytes_freed },
        } => assert_eq!((count, bytes_freed), (1, 5)),
        other => panic!("one package should have been deleted: {other:?}"),
    }
    assert_eq!(left, [false, true, true, true]);
}
