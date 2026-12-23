//! Phase 46 — finding the dnf/rpm-installed applications the unified uninstaller offers.
//!
//! Nothing here runs `rpm`: every parser is fed captured text directly. `scan_installed_apps`
//! itself (the real subprocess-spawning entry point) is deliberately left untested here,
//! following this codebase's existing convention — see `tests/phase-33/dpkg_installed_apps.rs`'s
//! own doc comment — that an I/O wrapper function is exercised only through its pure
//! parse/assemble counterparts. `assemble_installed_apps` itself is already fully tested there
//! and is not re-tested here; only `cleanux-dnf`'s own new functions are.

use cleanux_dnf::{parse_rpm_qa_output, parse_rpm_query_file_output};

// ---------------------------------------------------------------------------------------
// parse_rpm_qa_output
// ---------------------------------------------------------------------------------------

#[test]
fn every_field_comes_through() {
    let output = "gnome-calculator\t1:50.0-1.fc40\t3547136\tGNOME Calculator\n";
    let facts = parse_rpm_qa_output(output);
    let calc = facts.get("gnome-calculator").expect("must parse");

    assert_eq!(calc.version, "1:50.0-1.fc40");
    assert_eq!(calc.size_bytes, 3_547_136);
}

#[test]
fn size_is_already_bytes_unlike_dpkgs_kib_field() {
    // rpm's %{SIZE} is bytes already — no ×1024 conversion, unlike dpkg's Installed-Size.
    let output = "htop\t3.3.0-1.fc40\t500000\tInteractive process viewer\n";
    let facts = parse_rpm_qa_output(output);
    assert_eq!(facts["htop"].size_bytes, 500_000);
}

#[test]
fn architecture_is_always_empty_since_arch_is_not_in_the_queryformat() {
    let output = "htop\t3.3.0-1.fc40\t500000\tInteractive process viewer\n";
    let facts = parse_rpm_qa_output(output);
    assert_eq!(facts["htop"].architecture, "");
}

#[test]
fn permissive_defaults_never_exclude_an_rpm_listed_app() {
    // rpm has no essential/priority/status concepts — the defaults must all read as
    // "removable" so `PackageFacts::is_removable` never wrongly drops an rpm package.
    let output = "htop\t3.3.0-1.fc40\t500000\tInteractive process viewer\n";
    let facts = parse_rpm_qa_output(output);
    let htop = &facts["htop"];

    assert!(!htop.essential);
    assert_eq!(htop.priority, "optional");
    assert_eq!(htop.status, "install ok installed");
    assert!(
        htop.is_removable(),
        "CRITICAL: an ordinary rpm package must never be excluded from the uninstaller"
    );
}

#[test]
fn a_line_with_missing_fields_is_dropped() {
    let output = "incomplete-line\tonly-two-fields\n\
                  gnome-calculator\t1:50.0-1.fc40\t3547136\tGNOME Calculator\n";
    let facts = parse_rpm_qa_output(output);

    assert!(!facts.contains_key("incomplete-line"));
    assert!(facts.contains_key("gnome-calculator"));
}

#[test]
fn a_line_with_an_empty_name_is_dropped() {
    let output = "\t1.0-1\t100\tsummary\n\
                  htop\t3.3.0-1.fc40\t500000\tInteractive process viewer\n";
    let facts = parse_rpm_qa_output(output);

    assert_eq!(facts.len(), 1);
    assert!(facts.contains_key("htop"));
}

#[test]
fn an_unparseable_size_defaults_to_zero_rather_than_dropping_the_row() {
    let output = "weird-pkg\t1.0-1\tnot-a-number\tsummary\n";
    let facts = parse_rpm_qa_output(output);
    assert_eq!(facts["weird-pkg"].size_bytes, 0);
}

#[test]
fn empty_output_finds_nothing() {
    assert!(parse_rpm_qa_output("").is_empty());
}

// ---------------------------------------------------------------------------------------
// parse_rpm_query_file_output
// ---------------------------------------------------------------------------------------

#[test]
fn a_single_owner_line_is_the_answer() {
    let owner = parse_rpm_query_file_output("gnome-calculator\n");
    assert_eq!(owner.as_deref(), Some("gnome-calculator"));
}

#[test]
fn an_unowned_path_produces_nothing() {
    // `rpm -qf` prints "file /foo is not owned by any package" to stderr and nothing to
    // stdout — a caller reading only stdout must not invent an owner from an empty string.
    assert_eq!(parse_rpm_query_file_output(""), None);
}

#[test]
fn more_than_one_line_is_never_positionally_guessed_at() {
    // Unlike `dpkg -S`, `rpm -qf` output does not echo the path back — so if more than one
    // line ever comes back from a single-path query, there is no safe way to tell which
    // line is the real answer. CRITICAL: this must return None, never the first line.
    let owner = parse_rpm_query_file_output("pkg-a\npkg-b\n");
    assert_eq!(
        owner, None,
        "CRITICAL: an ambiguous multi-line answer must never be guessed at"
    );
}

#[test]
fn blank_lines_around_the_answer_are_ignored() {
    let owner = parse_rpm_query_file_output("\n\nhtop\n\n");
    assert_eq!(owner.as_deref(), Some("htop"));
}
