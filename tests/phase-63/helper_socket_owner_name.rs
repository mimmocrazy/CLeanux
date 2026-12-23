//! Phase 63 — a process cannot hide its sockets by giving itself a name that is not UTF-8.

use super::read_comm_and_start_time;

#[test]
fn a_name_that_is_not_utf8_is_still_reported() {
    let dir = std::env::temp_dir().join(format!("cleanux-phase63-comm-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut stat = b"42 (\xff\xfebad) S 1".to_vec();
    stat.extend(b" 0".repeat(17));
    stat.extend(b" 4500 0 0\n");
    std::fs::write(dir.join("stat"), stat).unwrap();

    let answer = read_comm_and_start_time(&dir);
    std::fs::remove_dir_all(&dir).unwrap();

    assert_eq!(answer, Some(("\u{fffd}\u{fffd}bad".to_string(), 4500)));
}
