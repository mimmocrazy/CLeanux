//! Phase 25A — `DevCacheReport::from_items`'s grouping and per-group re-sorting.
//!
//! `scan_projects`/`scan_global_caches` themselves are already exhaustively covered against
//! fixture trees in `cleanux-devcache`'s own tests (`tests/phase-25a/devcache_scan.rs`). What's
//! specific to this layer is purely in-memory: grouping a flat item list by ecosystem, and
//! keeping each group "largest first" once the global cache (appended after the already-sorted
//! project items) is folded in.

use std::path::PathBuf;

use cleanux_devcache::{DevCacheItem, DevCacheScope, DevEcosystem};

use super::DevCacheReport;

fn item(
    ecosystem: DevEcosystem,
    scope: DevCacheScope,
    name: &str,
    size_bytes: u64,
) -> DevCacheItem {
    DevCacheItem {
        ecosystem,
        scope,
        name: name.to_string(),
        path: PathBuf::from(name),
        size_bytes,
        modified_unix: None,
    }
}

#[test]
fn items_are_grouped_by_ecosystem() {
    let report = DevCacheReport::from_items(vec![
        item(DevEcosystem::Rust, DevCacheScope::Project, "a/target", 10),
        item(
            DevEcosystem::Node,
            DevCacheScope::Project,
            "b/node_modules",
            20,
        ),
        item(DevEcosystem::Python, DevCacheScope::Project, "c/.venv", 30),
    ]);

    assert_eq!(report.rust.len(), 1);
    assert_eq!(report.node.len(), 1);
    assert_eq!(report.python.len(), 1);
    assert_eq!(report.rust[0].name, "a/target");
    assert_eq!(report.node[0].name, "b/node_modules");
    assert_eq!(report.python[0].name, "c/.venv");
}

#[test]
fn an_empty_item_list_yields_three_empty_groups() {
    let report = DevCacheReport::from_items(Vec::new());
    assert!(report.rust.is_empty());
    assert!(report.node.is_empty());
    assert!(report.python.is_empty());
}

#[test]
fn each_group_is_sorted_largest_first_even_after_a_global_cache_is_appended() {
    // Mirrors scan_dev_caches's own shape: project items first (already size-sorted among
    // themselves), the ecosystem's global cache appended after — here deliberately smaller
    // than one of the project items, so an un-resorted group would fail this assertion.
    let report = DevCacheReport::from_items(vec![
        item(
            DevEcosystem::Rust,
            DevCacheScope::Project,
            "big/target",
            500,
        ),
        item(
            DevEcosystem::Rust,
            DevCacheScope::Project,
            "small/target",
            5,
        ),
        item(
            DevEcosystem::Rust,
            DevCacheScope::Global,
            "~/.cargo/registry",
            100,
        ),
    ]);

    let sizes: Vec<u64> = report.rust.iter().map(|i| i.size_bytes).collect();
    assert_eq!(sizes, vec![500, 100, 5]);
}
