//! The helper's audit trail reaches the app's own stderr, and so the journal.
//!
//! Seen on Arch: after a deletion with the password, the journal had `pkexec`'s line and neither
//! of the helper's. The app was capturing the helper's stderr and dropping it.
//!
//! What a process inherits can only be seen from outside it, so the test runs itself again and
//! reads that second run. The helper is a temporary script; `pkexec` is `/bin/sh`.

use std::process::Command;

const SCRIPT: &str = "CLEANUX_QA_FAKE_HELPER";
const NAME: &str = "helper::helper_audit::the_audit_trail_is_not_swallowed";

#[test]
fn the_audit_trail_is_not_swallowed() {
    if let Ok(script) = std::env::var(SCRIPT) {
        let child = super::start("/bin/sh", &script).expect("the script starts");
        let output = child.wait_with_output().expect("the script ends");
        assert_eq!(String::from_utf8_lossy(&output.stdout), "the response\n");
        return;
    }

    let script = std::env::temp_dir().join(format!("cleanux-audit-{}.sh", std::process::id()));
    std::fs::write(
        &script,
        "echo 'the response'\necho 'RUNNING action' >&2\necho 'OUTCOME ok' >&2\n",
    )
    .expect("the script is written");

    let again = Command::new(std::env::current_exe().expect("this test's own path"))
        .args(["--exact", NAME, "--nocapture"])
        .env(SCRIPT, &script)
        .output()
        .expect("the test runs again");
    std::fs::remove_file(&script).expect("the script is removed");

    let seen = String::from_utf8_lossy(&again.stderr);
    assert!(again.status.success(), "{seen}");
    assert!(
        String::from_utf8_lossy(&again.stdout).contains("1 passed"),
        "the second run must run this same test"
    );
    assert!(seen.contains("RUNNING action"), "{seen}");
    assert!(seen.contains("OUTCOME ok"), "{seen}");
}
