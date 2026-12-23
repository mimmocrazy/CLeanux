//! Phase 41 — `pkexec` resolved by absolute path, not `$PATH`.
//!
//! `prompt_bug_audit.md` found `Command::new("pkexec")` in `src-tauri/src/helper.rs`: every
//! privileged action in this app goes through that one call, and resolving the executable by
//! name means whatever comes first on `$PATH` runs with the authentication prompt this app is
//! about to raise. A pure source guard rather than a functional test — there is no sandboxed
//! way to exercise the real polkit round trip in CI — but it does mean the fix cannot silently
//! regress the next time this file is touched.
//!
//! Registered as a plain `[[test]]` in `src-tauri/Cargo.toml` rather than embedded in
//! `helper.rs` itself: it only reads that file's own source text, so it needs no access to the
//! crate at all.

#[test]
fn pkexec_is_never_resolved_through_path_again() {
    let source = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/helper.rs"))
        .expect("read helper.rs");

    assert!(
        !source.contains("Command::new(\"pkexec\")"),
        "pkexec must be resolved by absolute path, never looked up on $PATH"
    );
    assert!(
        source.contains("PKEXEC_BINARY"),
        "the absolute-path constant must still exist and be used at the call site"
    );
    assert!(
        source.contains("\"/usr/bin/pkexec\""),
        "the constant must point at pkexec's real, fixed install location"
    );
}
