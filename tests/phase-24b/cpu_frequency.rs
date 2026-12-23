//! Phase 24B — CPU frequency headline figure, averaged from `cpufreq` sysfs readings with a
//! `/proc/cpuinfo` fallback for the environments that don't expose `cpufreq` at all.

use cleanux_procs::cpu_frequency_ghz;

const CPUINFO_FOUR_CORES: &str = "\
processor\t: 0
cpu MHz\t\t: 2400.000
processor\t: 1
cpu MHz\t\t: 2400.000
processor\t: 2
cpu MHz\t\t: 3600.000
processor\t: 3
cpu MHz\t\t: 3600.000
";

#[test]
fn averages_scaling_cur_freq_khz_when_present() {
    // 2.4 GHz and 3.0 GHz -> 2.7 GHz average.
    let ghz = cpu_frequency_ghz(&[2_400_000, 3_000_000], "").expect("expected a reading");
    assert!((ghz - 2.7).abs() < 0.001, "got {ghz}");
}

#[test]
fn prefers_scaling_cur_freq_over_cpuinfo_when_both_are_present() {
    let ghz = cpu_frequency_ghz(&[1_000_000], CPUINFO_FOUR_CORES).expect("expected a reading");
    assert!((ghz - 1.0).abs() < 0.001, "got {ghz}");
}

#[test]
fn falls_back_to_proc_cpuinfo_when_no_cpufreq_readings_exist() {
    // (2400 + 2400 + 3600 + 3600) / 4 = 3000 MHz -> 3.0 GHz.
    let ghz = cpu_frequency_ghz(&[], CPUINFO_FOUR_CORES).expect("expected a reading");
    assert!((ghz - 3.0).abs() < 0.001, "got {ghz}");
}

#[test]
fn no_data_from_either_source_reports_none() {
    assert_eq!(cpu_frequency_ghz(&[], ""), None);
}

#[test]
fn unparseable_cpuinfo_lines_are_skipped_rather_than_failing_the_whole_reading() {
    let cpuinfo = "\
cpu MHz\t\t: not-a-number
cpu MHz\t\t: 2000.000
";
    let ghz = cpu_frequency_ghz(&[], cpuinfo).expect("expected a reading from the valid line");
    assert!((ghz - 2.0).abs() < 0.001, "got {ghz}");
}

#[test]
fn cpuinfo_with_no_frequency_field_at_all_reports_none() {
    let cpuinfo = "processor\t: 0\nvendor_id\t: GenuineIntel\n";
    assert_eq!(cpu_frequency_ghz(&[], cpuinfo), None);
}
