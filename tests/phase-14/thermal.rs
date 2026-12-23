//! Phase 14 — picking the CPU package's thermal zone.

use cleanux_procs::highest_cpu_zone;

#[test]
fn prefers_the_x86_package_sensor_over_an_earlier_zone() {
    let zones = vec![
        ("acpitz".to_string(), "38000".to_string(), None),
        ("x86_pkg_temp".to_string(), "52500".to_string(), None),
    ];

    let (label, celsius, _) = highest_cpu_zone(&zones).expect("expected a zone");

    assert_eq!(label, "x86_pkg_temp");
    assert!((celsius - 52.5).abs() < 0.001);
}

#[test]
fn a_type_that_merely_mentions_cpu_is_also_preferred() {
    let zones = vec![
        ("iwlwifi".to_string(), "40000".to_string(), None),
        ("cpu-thermal".to_string(), "61000".to_string(), None),
    ];

    let (label, celsius, _) = highest_cpu_zone(&zones).expect("expected a zone");

    assert_eq!(label, "cpu-thermal");
    assert!((celsius - 61.0).abs() < 0.001);
}

#[test]
fn falls_back_to_the_first_zone_when_none_look_like_a_cpu() {
    let zones = vec![
        ("iwlwifi".to_string(), "40000".to_string(), None),
        ("nvme".to_string(), "35000".to_string(), None),
    ];

    let (label, celsius, _) = highest_cpu_zone(&zones).expect("expected a zone");

    assert_eq!(label, "iwlwifi");
    assert!((celsius - 40.0).abs() < 0.001);
}

#[test]
fn no_zones_reports_nothing_rather_than_a_fabricated_temperature() {
    assert_eq!(highest_cpu_zone(&[]), None);
}

#[test]
fn an_unparseable_temperature_reports_nothing() {
    let zones = vec![("x86_pkg_temp".to_string(), "not a number".to_string(), None)];

    assert_eq!(highest_cpu_zone(&zones), None);
}

#[test]
fn the_ceiling_passes_through_unexamined() {
    let zones = vec![(
        "x86_pkg_temp".to_string(),
        "52500".to_string(),
        Some(100_000),
    )];

    let (_, _, ceiling) = highest_cpu_zone(&zones).expect("expected a zone");

    assert_eq!(ceiling, Some(100_000));
}
