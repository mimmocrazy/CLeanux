//! Phase 67 — on Fedora the app reads the index that "Refresh index" refreshes.
//!
//! The container test proves the effect: with no network, the list is still the system's.

use cleanux_updates::dnf_check_update_arguments;

#[test]
fn the_system_index_is_read_only_where_there_is_one() {
    let root = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("phase67-dnf-index");
    let _ = std::fs::remove_dir_all(&root);
    let missing = root.join("none");
    assert_eq!(dnf_check_update_arguments(&missing), ["check-update"]);

    // dnf creates the folder of a source before it has downloaded anything.
    let source = root.join("updates-3cc07c89a20302f2/repodata");
    std::fs::create_dir_all(&source).unwrap();
    assert_eq!(dnf_check_update_arguments(&root), ["check-update"]);

    std::fs::write(source.join("repomd.xml"), "").unwrap();
    assert_eq!(
        dnf_check_update_arguments(&root),
        [
            "check-update".to_string(),
            "-C".to_string(),
            format!("--setopt=cachedir={}", root.display()),
        ]
    );
}
