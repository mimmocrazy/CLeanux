//! Phase 9 — what is reclaimable, and what only looks reclaimable.
//!
//! `docker system df` is where the "I got 40 GB back" stories come from, and it is also where a
//! cleaner tool can most easily overstate itself. Two figures in this data do not mean what
//! they appear to: a volume whose size the daemon did not compute is not empty, and an image's
//! `Size` includes layers other images are still using. Both are tested here, because both are
//! numbers this app promises to a user before it deletes anything.

use cleanux_docker::usage::parse_system_df;

const DF: &str = r#"{
  "LayersSize": 1092588,
  "Images": [
    {"Id":"sha256:aaaa","RepoTags":["nginx:alpine"],"Created":1700000000,
     "Size":50000000,"SharedSize":10000000,"Containers":1},
    {"Id":"sha256:bbbb","RepoTags":["<none>:<none>"],"Created":1700000100,
     "Size":300000000,"SharedSize":100000000,"Containers":0},
    {"Id":"sha256:cccc","RepoTags":["old-app:v1"],"Created":1699000000,
     "Size":20000000,"SharedSize":0,"Containers":0}
  ],
  "Containers": [],
  "Volumes": [
    {"Name":"shop_pgdata","Driver":"local","Mountpoint":"/var/lib/docker/volumes/shop_pgdata/_data",
     "UsageData":{"Size":734003200,"RefCount":1}},
    {"Name":"orphan_cache","Driver":"local","Mountpoint":"/var/lib/docker/volumes/orphan_cache/_data",
     "UsageData":{"Size":1073741824,"RefCount":0}},
    {"Name":"unknown_size","Driver":"local","Mountpoint":"/var/lib/docker/volumes/unknown_size/_data",
     "UsageData":{"Size":-1,"RefCount":0}}
  ],
  "BuildCache": [
    {"ID":"cache1","Description":"RUN apt-get update","Size":2000000000,"InUse":false,
     "Shared":false,"LastUsedAt":"2024-05-11T09:31:02.123456789Z"},
    {"ID":"cache2","Description":"COPY . .","Size":500000000,"InUse":true,"Shared":false}
  ]
}"#;

fn parsed() -> cleanux_docker::Reclaimable {
    parse_system_df(DF.as_bytes()).expect("the fixture should parse")
}

#[test]
fn only_volumes_nothing_references_are_offered() {
    let reclaimable = parsed();
    let names: Vec<_> = reclaimable
        .volumes
        .iter()
        .map(|volume| volume.name.as_str())
        .collect();

    assert!(
        !names.contains(&"shop_pgdata"),
        "a volume a container is using is somebody's database, not garbage"
    );
    assert!(names.contains(&"orphan_cache"));
}

#[test]
fn a_volume_of_unknown_size_is_listed_as_unknown_not_as_empty() {
    // `0 B` would understate what a deletion removes, and a user who deletes on that basis was
    // told something false.
    let reclaimable = parsed();
    let unknown = reclaimable
        .volumes
        .iter()
        .find(|volume| volume.name == "unknown_size")
        .expect("still offered, just without a figure");

    assert_eq!(unknown.size_bytes, None);
    assert_eq!(reclaimable.sizes_unknown, 1);
}

#[test]
fn a_volume_whose_reference_count_is_unknown_is_left_alone() {
    // -1 means the daemon did not compute it. Reading that as "nothing uses it" is how a
    // cleaner deletes a database.
    let reclaimable = parse_system_df(
        br#"{"Volumes":[{"Name":"mystery","UsageData":{"Size":10,"RefCount":-1}}]}"#,
    )
    .expect("parses");

    assert!(reclaimable.volumes.is_empty());
}

#[test]
fn an_image_in_use_is_not_offered() {
    let reclaimable = parsed();

    assert!(
        !reclaimable
            .images
            .iter()
            .any(|image| image.id == "sha256:aaaa"),
        "a container is built on it"
    );
}

#[test]
fn an_untagged_build_leftover_is_flagged_and_comes_first() {
    let reclaimable = parsed();

    assert_eq!(reclaimable.images[0].id, "sha256:bbbb");
    assert!(reclaimable.images[0].dangling);
    assert!(
        reclaimable.images[0].tags.is_empty(),
        "<none>:<none> is not a tag, it is the absence of one"
    );
}

#[test]
fn an_images_shared_layers_are_not_promised_as_freed_space() {
    // 300 MB on disk, 100 MB of it shared with another image: deleting it frees 200 MB, and the
    // dialog must say 200.
    let reclaimable = parsed();
    let dangling = &reclaimable.images[0];

    assert_eq!(dangling.size_bytes, 300_000_000);
    assert_eq!(dangling.shared_bytes, 100_000_000);
    assert_eq!(dangling.exclusive_bytes, 200_000_000);
}

#[test]
fn a_tagged_but_unused_image_is_still_offered() {
    let reclaimable = parsed();

    let old = reclaimable
        .images
        .iter()
        .find(|image| image.id == "sha256:cccc")
        .expect("nothing is using it");
    assert!(!old.dangling);
    assert_eq!(old.tags, vec!["old-app:v1".to_string()]);
}

#[test]
fn the_build_cache_separates_what_a_prune_would_take() {
    let reclaimable = parsed();

    assert_eq!(reclaimable.build_cache.reclaimable_bytes, 2_000_000_000);
    assert_eq!(reclaimable.build_cache.in_use_bytes, 500_000_000);
    assert_eq!(reclaimable.build_cache.entries.len(), 2);
}

#[test]
fn a_build_cache_timestamp_is_read_when_it_is_there() {
    let reclaimable = parsed();
    let newest = &reclaimable.build_cache.entries[0];

    // 2024-05-11T09:31:02Z
    assert_eq!(newest.last_used_epoch, Some(1_715_419_862));
    // The entry with no timestamp reports none rather than 1970.
    assert_eq!(reclaimable.build_cache.entries[1].last_used_epoch, None);
}

#[test]
fn the_total_counts_exclusive_image_bytes_only() {
    let reclaimable = parsed();

    // orphan_cache 1 GiB + exclusive image bytes (200 MB + 20 MB) + 2 GB of build cache.
    // The unknown-size volume contributes nothing, and is reported separately.
    assert_eq!(
        reclaimable.total_known_bytes(),
        1_073_741_824 + 200_000_000 + 20_000_000 + 2_000_000_000
    );
}

#[test]
fn a_clean_daemon_reports_nothing_to_do() {
    let reclaimable = parse_system_df(
        br#"{"LayersSize":0,"Images":[],"Containers":[],"Volumes":[],"BuildCache":[]}"#,
    )
    .expect("parses");

    assert!(reclaimable.is_empty());
    assert_eq!(reclaimable.total_known_bytes(), 0);
    assert_eq!(reclaimable.sizes_unknown, 0);
}

#[test]
fn missing_sections_are_empty_rather_than_fatal() {
    // Older daemons omit `BuildCache` entirely. That is not a reason to show nothing.
    let reclaimable = parse_system_df(br#"{"LayersSize":0}"#).expect("parses");

    assert!(reclaimable.is_empty());
}

#[test]
fn something_that_is_not_an_object_is_an_error() {
    assert!(parse_system_df(b"[]").is_err());
    assert!(parse_system_df(b"not json").is_err());
}
