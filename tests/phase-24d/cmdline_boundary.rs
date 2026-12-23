//! Phase 24D — the narrowed `cmdline` guard.
//!
//! Before this phase, `tests/phase-23d/exe_link.rs` asserted `cmdline` was read nowhere in
//! `cleanux-net` at all. That absolute rule is gone: `Holder.cmdline` now exists, populated for
//! the current user's own processes only, on the same permission boundary that already gated
//! `exe`. What must still hold, and what this test guards instead, is the boundary the
//! privileged path never crosses: a command line is never read for a process the caller does
//! not own, so `crates/cleanux-helper` (which runs as root and can see every process) and
//! `crates/cleanux-protocol` (the wire contract it speaks) must never contain live code that
//! reads or carries one — only doc comments that explain the deliberate absence, which this
//! test's own text is written to not trip.

use std::path::{Path, PathBuf};

#[test]
fn cmdline_is_read_nowhere_in_the_privileged_path() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("workspace root");
    let mut offenders = Vec::new();

    for crate_dir in ["crates/cleanux-helper/src", "crates/cleanux-protocol/src"] {
        for entry in walk(&root.join(crate_dir)) {
            let text = std::fs::read_to_string(&entry).expect("readable source file");
            for (number, line) in text.lines().enumerate() {
                // Strip everything from the first `//` on, so a doc comment explaining *why*
                // cmdline is refused here (both crates carry one, by name) cannot trip the
                // guard it documents.
                let code = line.split("//").next().unwrap_or("");
                if code.contains("cmdline") {
                    offenders.push(format!("{}:{}: {line}", entry.display(), number + 1));
                }
            }
        }
    }

    assert!(
        offenders.is_empty(),
        "cmdline must never be read in the privileged helper or its protocol: {offenders:#?}"
    );
}

fn walk(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    if !dir.exists() {
        return files;
    }
    for entry in std::fs::read_dir(dir).expect("readable src directory") {
        let entry = entry.expect("readable directory entry").path();
        if entry.is_dir() {
            files.extend(walk(&entry));
        } else if entry.extension().is_some_and(|ext| ext == "rs") {
            files.push(entry);
        }
    }
    files
}
