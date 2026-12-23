//! Phase 23B — a ceiling for the sensors card's bars.
//!
//! A bar needs something to be a fraction *of*, and a hardcoded ceiling would be a lie: 70 °C is
//! hot for an NVMe drive and unremarkable for a CPU package. `read_zones` now also reads each
//! zone's trip points and takes the lowest `passive` or `critical` one as that zone's ceiling —
//! `hot` and the numbered `active` points are fan-curve steps, not limits, so they are ignored.
//!
//! Every test builds its own `/sys/class/thermal` under a temporary directory, the same fixture
//! pattern Phase 22B's `vitals.rs` tests use. Nothing here reads the sensors of the machine
//! running the suite.

use std::path::{Path, PathBuf};

use cleanux_lib::vitals::read_zones;

/// A fixture `/sys/class/thermal`, removed when the test ends.
struct Thermal {
    root: PathBuf,
}

impl Thermal {
    fn new(name: &str) -> Self {
        let root = std::env::temp_dir().join(format!(
            "cleanux-phase23b-{name}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("thermal root");
        Self { root }
    }

    fn zone(&self, dir: &str, zone_type: &str, millidegrees: &str) -> &Self {
        let path = self.root.join(dir);
        std::fs::create_dir_all(&path).expect("zone dir");
        std::fs::write(path.join("type"), format!("{zone_type}\n")).expect("type");
        std::fs::write(path.join("temp"), format!("{millidegrees}\n")).expect("temp");
        self
    }

    /// One trip point on an already-created zone directory.
    fn trip(&self, dir: &str, index: u32, trip_type: &str, millidegrees: &str) -> &Self {
        let path = self.root.join(dir);
        std::fs::write(
            path.join(format!("trip_point_{index}_type")),
            format!("{trip_type}\n"),
        )
        .expect("trip type");
        std::fs::write(
            path.join(format!("trip_point_{index}_temp")),
            format!("{millidegrees}\n"),
        )
        .expect("trip temp");
        self
    }

    /// A trip point whose temperature file will not parse — a driver quirk, not a real reading.
    fn malformed_trip(&self, dir: &str, index: u32, trip_type: &str) -> &Self {
        let path = self.root.join(dir);
        std::fs::write(
            path.join(format!("trip_point_{index}_type")),
            format!("{trip_type}\n"),
        )
        .expect("trip type");
        std::fs::write(
            path.join(format!("trip_point_{index}_temp")),
            "not a number\n",
        )
        .expect("trip temp");
        self
    }

    fn path(&self) -> &Path {
        &self.root
    }
}

impl Drop for Thermal {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

/// `(label, ceiling)` for every zone the walk returned, in the order it returned them.
fn ceilings(thermal: &Thermal) -> Vec<(String, Option<i32>)> {
    read_zones(thermal.path())
        .into_iter()
        .map(|(zone_type, _, ceiling)| (zone_type.trim().to_string(), ceiling))
        .collect()
}

#[test]
fn a_zone_with_no_trip_points_has_no_ceiling() {
    let thermal = Thermal::new("no-trips");
    thermal.zone("thermal_zone0", "acpitz", "45000");

    assert_eq!(ceilings(&thermal), [("acpitz".to_string(), None)]);
}

#[test]
fn a_single_critical_trip_point_is_the_ceiling() {
    let thermal = Thermal::new("single-critical");
    thermal.zone("thermal_zone0", "x86_pkg_temp", "52000");
    thermal.trip("thermal_zone0", 0, "critical", "100000");

    assert_eq!(
        ceilings(&thermal),
        [("x86_pkg_temp".to_string(), Some(100_000))]
    );
}

#[test]
fn the_lowest_of_several_passive_and_critical_points_wins() {
    // Throttling starting (passive) is the more useful ceiling to draw a bar against than the
    // point where the kernel shuts the machine down (critical) — and real hardware exposes both.
    let thermal = Thermal::new("lowest-wins");
    thermal.zone("thermal_zone0", "x86_pkg_temp", "70000");
    thermal
        .trip("thermal_zone0", 0, "active", "60000")
        .trip("thermal_zone0", 1, "passive", "85000")
        .trip("thermal_zone0", 2, "critical", "105000");

    assert_eq!(
        ceilings(&thermal),
        [("x86_pkg_temp".to_string(), Some(85_000))]
    );
}

#[test]
fn a_zone_whose_only_trip_point_is_hot_has_no_ceiling() {
    // `hot` is a fan-curve step, not a limit — reporting it as the ceiling would draw the bar
    // full long before the zone is actually in danger.
    let thermal = Thermal::new("hot-only");
    thermal.zone("thermal_zone0", "nvme", "50000");
    thermal.trip("thermal_zone0", 0, "hot", "75000");

    assert_eq!(ceilings(&thermal), [("nvme".to_string(), None)]);
}

#[test]
fn numbered_active_points_are_ignored_too() {
    let thermal = Thermal::new("active-only");
    thermal.zone("thermal_zone0", "acpitz", "40000");
    thermal.trip("thermal_zone0", 0, "active0", "50000").trip(
        "thermal_zone0",
        1,
        "active1",
        "60000",
    );

    assert_eq!(ceilings(&thermal), [("acpitz".to_string(), None)]);
}

#[test]
fn an_unreadable_trip_temperature_yields_no_ceiling_not_a_default() {
    let thermal = Thermal::new("malformed");
    thermal.zone("thermal_zone0", "x86_pkg_temp", "55000");
    thermal.malformed_trip("thermal_zone0", 0, "critical");

    assert_eq!(
        ceilings(&thermal),
        [("x86_pkg_temp".to_string(), None)],
        "a trip file that fails to parse must not fall back to a fabricated ceiling"
    );
}

#[test]
fn a_malformed_trip_point_does_not_hide_a_later_valid_one() {
    let thermal = Thermal::new("malformed-then-valid");
    thermal.zone("thermal_zone0", "x86_pkg_temp", "55000");
    thermal.malformed_trip("thermal_zone0", 0, "critical").trip(
        "thermal_zone0",
        1,
        "critical",
        "95000",
    );

    assert_eq!(
        ceilings(&thermal),
        [("x86_pkg_temp".to_string(), Some(95_000))]
    );
}

#[test]
fn zone_ordering_is_still_the_numeric_suffix_with_ceilings_present() {
    let thermal = Thermal::new("ordering");
    thermal.zone("thermal_zone0", "nvme", "38000");
    thermal.zone("thermal_zone1", "x86_pkg_temp", "62000");
    thermal.trip("thermal_zone1", 0, "critical", "100000");

    assert_eq!(
        ceilings(&thermal),
        [
            ("nvme".to_string(), None),
            ("x86_pkg_temp".to_string(), Some(100_000)),
        ]
    );
}

#[test]
fn a_machine_with_no_thermal_driver_reports_no_ceilings_either() {
    let missing = std::env::temp_dir().join("cleanux-phase23b-no-such-thermal-tree");
    let _ = std::fs::remove_dir_all(&missing);

    assert!(read_zones(&missing).is_empty());
}
