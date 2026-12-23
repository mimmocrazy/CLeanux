//! Phase 34, item 10 (TC-M3) — pure-logic coverage for `processes.rs`.
//!
//! `listing`, `attach_icons`, `current_icon_theme`, and `read_system_summary` all reach real
//! `/proc`, spawn `gsettings`, or touch `ProcessState`'s filesystem-backed icon cache, so none
//! of them are called directly here — per the test isolation rule, this file never touches the
//! real `/proc`, the real icon theme, or spawns a real subprocess. What each of them owns that
//! is actually pure — the memory-inexactness aggregation, the `gsettings` output parsing, and
//! the loadavg-missing degradation — was pulled out into free functions, and those are what
//! this file exercises.

use cleanux_procs::{GroupSignal, PackageOrigin};

use super::*;

/// A minimal fixture `AppGroup` — every field but `memory_exact` is irrelevant to
/// `has_inexact_memory`, so the rest take arbitrary-but-valid values.
fn group(memory_exact: bool) -> AppGroup {
    AppGroup {
        key: "example".to_string(),
        name: "Example".to_string(),
        icon: None,
        icon_data_uri: None,
        origin: PackageOrigin::Deb,
        signal: GroupSignal::CgroupApp,
        processes: Vec::new(),
        memory_kilobytes: 0,
        memory_exact,
        is_system: false,
        cpu_percent: None,
        started_ticks: 0,
        threads: None,
    }
}

mod has_inexact_memory_tests {
    use super::*;

    #[test]
    fn false_when_every_group_is_exact() {
        assert!(!has_inexact_memory(&[group(true), group(true)]));
    }

    #[test]
    fn true_when_any_group_fell_back_to_rss() {
        assert!(has_inexact_memory(&[group(true), group(false)]));
    }

    #[test]
    fn false_for_an_empty_list_rather_than_panicking() {
        assert!(!has_inexact_memory(&[]));
    }
}

mod parse_icon_theme_output_tests {
    use super::*;

    #[test]
    fn strips_the_single_quotes_gsettings_wraps_values_in() {
        assert_eq!(
            parse_icon_theme_output(b"'Yaru'\n"),
            Some("Yaru".to_string())
        );
    }

    #[test]
    fn strips_double_quotes_too() {
        assert_eq!(
            parse_icon_theme_output(b"\"Adwaita\"\n"),
            Some("Adwaita".to_string())
        );
    }

    #[test]
    fn an_empty_value_is_none_rather_than_an_empty_string() {
        assert_eq!(parse_icon_theme_output(b"''\n"), None);
        assert_eq!(parse_icon_theme_output(b""), None);
    }

    #[test]
    fn invalid_utf8_is_none_rather_than_a_panic() {
        assert_eq!(parse_icon_theme_output(&[0xFF, 0xFE, 0xFD]), None);
    }
}

mod build_system_summary_tests {
    use super::*;

    const MEMINFO: &str = "MemTotal:       16000000 kB\nMemAvailable:    8000000 kB\n";

    #[test]
    fn a_missing_loadavg_still_yields_a_summary_from_memory_alone() {
        // `read_system_summary` degrades a failed loadavg read to an empty string rather
        // than failing the whole summary — memory is the half nothing else on the card
        // shows, so it must survive on its own.
        assert!(build_system_summary(MEMINFO, "").is_some());
    }

    #[test]
    fn missing_memtotal_yields_no_summary_at_all() {
        assert!(build_system_summary("SomeOtherField: 1 kB\n", "0.1 0.2 0.3 1/200 1234").is_none());
    }

    #[test]
    fn a_present_loadavg_is_reflected_in_the_summary() {
        let with_load = build_system_summary(MEMINFO, "1.5 1.0 0.5 2/300 4321")
            .expect("valid meminfo must produce a summary");
        let without_load =
            build_system_summary(MEMINFO, "").expect("valid meminfo must produce a summary");

        assert_ne!(with_load.load_average, without_load.load_average);
    }
}
