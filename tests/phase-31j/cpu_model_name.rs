//! Phase 31J — the CPU's marketing name, for the Home hero card's `.header-aside`.
//!
//! `/proc/cpuinfo` repeats `"model name"` once per logical core; every real machine reports
//! the same string on every line, so the first match is the whole answer. The interesting
//! failure mode is the environments that omit the field altogether (some virtualized/ARM
//! setups) — there the caller must hide the figure rather than show a blank or fabricated
//! name, so `None` is the only acceptable answer, never `Some(String::new())`.

use cleanux_procs::cpu_model_name;

const CPUINFO_TWO_CORES: &str = "\
processor\t: 0
vendor_id\t: GenuineIntel
model name\t: Intel(R) Core(TM) i7-13700H
cpu MHz\t\t: 2400.000

processor\t: 1
vendor_id\t: GenuineIntel
model name\t: Intel(R) Core(TM) i7-13700H
cpu MHz\t\t: 2400.000
";

#[test]
fn reads_the_first_matching_line() {
    assert_eq!(
        cpu_model_name(CPUINFO_TWO_CORES).as_deref(),
        Some("Intel(R) Core(TM) i7-13700H")
    );
}

#[test]
fn a_field_absent_entirely_reports_nothing_rather_than_a_blank() {
    // What some virtualized/ARM `/proc/cpuinfo` output actually looks like: no "model name"
    // field at all, not an empty one.
    let cpuinfo = "processor\t: 0\nvendor_id\t: ARM\ncpu MHz\t\t: 2000.000\n";

    assert_eq!(cpu_model_name(cpuinfo), None);
}

#[test]
fn a_present_but_empty_field_also_reports_nothing() {
    let cpuinfo = "processor\t: 0\nmodel name\t: \ncpu MHz\t\t: 2000.000\n";

    assert_eq!(cpu_model_name(cpuinfo), None);
}

#[test]
fn an_empty_cpuinfo_reports_nothing() {
    assert_eq!(cpu_model_name(""), None);
}
