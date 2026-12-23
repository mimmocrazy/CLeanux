//! Phase 63 — a process stays in the list when its name is not valid UTF-8.

use cleanux_procs::{ProcSource, ProcfsSource};

#[test]
fn a_name_that_is_not_utf8_does_not_hide_the_process() {
    let root = std::env::temp_dir().join(format!("cleanux-phase63-procs-{}", std::process::id()));
    let dir = root.join("42");
    std::fs::create_dir_all(&dir).unwrap();
    let mut stat = b"42 (\xff\xfebad) S 1".to_vec();
    stat.extend(b" 0".repeat(17));
    stat.extend(b" 4500 0 0\n");
    std::fs::write(dir.join("stat"), stat).unwrap();
    std::fs::write(
        dir.join("status"),
        b"Name:\t\xff\xfebad\nUid:\t1000\t1000\t1000\t1000\n",
    )
    .unwrap();

    let found = ProcfsSource::new(&root).stat(42).is_some();
    std::fs::remove_dir_all(&root).unwrap();
    assert!(found);
}
