//! Phase 67 — an answer that is read must not depend on the user's language.
//!
//! Most programs here translate what they print, and `pkexec` hands the language on to the
//! helper. Every place that starts one must therefore say which language it wants. This reads
//! the source, because a machine set to English cannot show the difference.

use std::path::{Path, PathBuf};

/// The two ways a program is started: the helper's, and everyone else's since phase 76.
const STARTS: [&str; 2] = ["Command::new(", "system_command("];

/// Calls that need no language: (end of the file's path, what is started, why).
const EXEMPT: &[(&str, &str, &str)] = &[
    ("src-tauri/src/helper.rs", "pkexec", "it answers in JSON"),
    (
        "src-tauri/src/helper_version.rs",
        "helper_path",
        "it answers in JSON",
    ),
    (
        "actions/packages.rs",
        "SNAP_BINARY",
        "smoke-test-booted.sh runs these in Italian",
    ),
    (
        "actions/systemd.rs",
        "SYSTEMCTL_BINARY",
        "property names and values are not translated",
    ),
    (
        "actions/docker.rs",
        "SYSTEMCTL_BINARY",
        "only the exit code is read",
    ),
    (
        "src-tauri/src/links.rs",
        "XDG_OPEN_BINARY",
        "nothing it prints is read, and the browser it starts must keep the user's language",
    ),
    (
        "cleanux-command/src/lib.rs",
        "program",
        "its callers say the language",
    ),
];

fn rust_files(directory: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(directory)
        .expect("a readable folder")
        .flatten()
    {
        let path = entry.path();
        if path.is_dir() {
            rust_files(&path, found);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            found.push(path);
        }
    }
}

#[test]
fn every_program_is_started_with_a_fixed_language() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut files = Vec::new();
    rust_files(&root.join("crates"), &mut files);
    rust_files(&root.join("src-tauri/src"), &mut files);

    let mut calls = 0;
    let mut wrong = Vec::new();
    for file in files {
        let text = std::fs::read_to_string(&file).expect("a readable file");
        let starts = STARTS
            .iter()
            .flat_map(|call| text.match_indices(call))
            .filter(|(at, _)| !text[..*at].ends_with("fn "));
        for (at, call) in starts {
            let line = text[..at].rfind('\n').map_or(0, |end| end + 1);
            if text[line..at].trim_start().starts_with("//") {
                continue;
            }
            calls += 1;
            // To the end of the function: some set it on a later line than the call.
            let rest = &text[at..];
            let function = &rest[..rest.find("\n}").unwrap_or(rest.len())];
            let started = &rest[call.len()..rest.find(')').expect("closed")];
            let exempt = EXEMPT
                .iter()
                .any(|(path, program, _)| file.ends_with(path) && started == *program);
            if !function.contains("\"LC_ALL\", \"C\"") && !exempt {
                wrong.push(format!("{}: {started}", file.display()));
            }
        }
    }
    assert!(calls > 20, "only {calls} calls found");
    assert!(
        wrong.is_empty(),
        "no fixed language for:\n{}",
        wrong.join("\n")
    );
}
