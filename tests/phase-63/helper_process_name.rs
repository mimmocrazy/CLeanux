//! Phase 63 — a live process whose name is not UTF-8 is not mistaken for one that has exited.

use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;

use super::read_start_time;

#[test]
fn a_live_process_with_a_name_that_is_not_utf8_has_a_start_time() {
    let dir = std::env::temp_dir().join(format!("cleanux-phase63-name-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // The kernel names a process after the file it was started from.
    let program = dir.join(OsStr::from_bytes(b"sleep\xff\xfe"));
    std::fs::write(&program, "#!/bin/sh\nread -r _\n").unwrap();
    std::fs::set_permissions(
        &program,
        std::os::unix::fs::PermissionsExt::from_mode(0o755),
    )
    .unwrap();
    let mut child = std::process::Command::new(&program)
        .stdin(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let pid = i32::try_from(child.id()).unwrap();

    let name = std::fs::read(format!("/proc/{pid}/comm")).unwrap();
    let start_time = read_start_time(pid);
    drop(child.stdin.take());
    child.wait().unwrap();
    std::fs::remove_dir_all(&dir).unwrap();

    assert_eq!(name, b"sleep\xff\xfe\n");
    assert!(start_time.is_some());
}
