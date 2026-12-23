//! Phase 22B — every thermal zone, not one.
//!
//! Before this phase the dashboard read all of `/sys/class/thermal/thermal_zone*/` and then threw
//! away everything except the CPU package. The kernel had already been asked; the answers were
//! discarded on the way to the UI.
//!
//! The walk now happens once and feeds two readings: `temperature`, which is unchanged and still
//! names one zone, and `temperatures`, which is every zone that reported a number. Two properties
//! matter enough to pin:
//!
//! - **Order is stable.** The card draws these side by side. A row that reshuffles itself between
//!   polls cannot be read, and `read_dir` makes no promise about order at all.
//! - **A zone that does not parse is dropped, never zeroed.** A VM with no thermal driver measures
//!   nothing, and 0 °C is a temperature — inventing one is worse than showing a dash.
//!
//! Every test builds its own `/sys/class/thermal` under a temporary directory. Nothing here reads
//! the sensors of the machine running the suite, whose zones would decide the result.

use std::path::{Path, PathBuf};

use cleanux_lib::vitals::{read_zones, IfaceKindWire, NetworkInterfaceInfo, SystemVitals};
use cleanux_procs::{highest_cpu_zone, readable_zones, SystemSummary, TaskSummary, TopProcess};

/// A fixture `/sys/class/thermal`, removed when the test ends.
struct Thermal {
    root: PathBuf,
}

impl Thermal {
    fn new(name: &str) -> Self {
        let root = std::env::temp_dir().join(format!(
            "cleanux-phase22b-{name}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("thermal root");
        Self { root }
    }

    /// One zone directory, exactly as the kernel lays it out: a `type` and a `temp`, both
    /// newline-terminated, the temperature in millidegrees.
    fn zone(&self, dir: &str, zone_type: &str, millidegrees: &str) -> &Self {
        let path = self.root.join(dir);
        std::fs::create_dir_all(&path).expect("zone dir");
        std::fs::write(path.join("type"), format!("{zone_type}\n")).expect("type");
        std::fs::write(path.join("temp"), format!("{millidegrees}\n")).expect("temp");
        self
    }

    /// A directory with no `temp` at all — some zones are exposed without one, and some refuse
    /// the read for a driver that is loaded but asleep.
    fn zone_without_temp(&self, dir: &str, zone_type: &str) -> &Self {
        let path = self.root.join(dir);
        std::fs::create_dir_all(&path).expect("zone dir");
        std::fs::write(path.join("type"), format!("{zone_type}\n")).expect("type");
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

/// The labels of every zone the walk returned, in the order it returned them.
fn labels(zones: &[(String, String, Option<i32>)]) -> Vec<String> {
    zones
        .iter()
        .map(|(zone_type, _, _)| zone_type.trim().to_string())
        .collect()
}

#[test]
fn every_zone_the_kernel_exposes_survives_the_walk() {
    let thermal = Thermal::new("all-zones");
    thermal
        .zone("thermal_zone0", "acpitz", "45000")
        .zone("thermal_zone1", "x86_pkg_temp", "62000")
        .zone("thermal_zone2", "nvme", "38500");

    assert_eq!(
        labels(&read_zones(thermal.path())),
        ["acpitz", "x86_pkg_temp", "nvme"]
    );
}

#[test]
fn zones_come_back_in_kernel_order_not_directory_order() {
    // Ten zones is where this bites: `read_dir` returns whatever the filesystem holds, and a
    // lexicographic tidy-up would put `thermal_zone10` between `zone1` and `zone2`. The card
    // draws these in a row, so an order that changes between polls is unreadable.
    let thermal = Thermal::new("kernel-order");
    for index in 0..12 {
        thermal.zone(
            &format!("thermal_zone{index}"),
            &format!("zone{index}"),
            &format!("{}000", 40 + index),
        );
    }

    let expected: Vec<String> = (0..12).map(|index| format!("zone{index}")).collect();
    assert_eq!(labels(&read_zones(thermal.path())), expected);
}

#[test]
fn a_directory_that_is_not_a_thermal_zone_is_ignored() {
    let thermal = Thermal::new("not-a-zone");
    thermal
        .zone("thermal_zone0", "x86_pkg_temp", "55000")
        // Real siblings under /sys/class/thermal on any machine with a fan.
        .zone("cooling_device0", "Processor", "0")
        .zone("cooling_device1", "intel_powerclamp", "0");

    assert_eq!(labels(&read_zones(thermal.path())), ["x86_pkg_temp"]);
}

#[test]
fn a_zone_whose_temperature_cannot_be_read_is_left_out_of_the_walk() {
    let thermal = Thermal::new("no-temp");
    thermal
        .zone("thermal_zone0", "x86_pkg_temp", "55000")
        .zone_without_temp("thermal_zone1", "iwlwifi_1");

    // Left out here rather than filtered downstream: a pair with no temperature is not a zone
    // either reading can say anything about.
    assert_eq!(labels(&read_zones(thermal.path())), ["x86_pkg_temp"]);
}

#[test]
fn a_machine_with_no_thermal_driver_reports_nothing_rather_than_zero() {
    // The VM case, and the reason `temperatures` is a vector rather than an `Option` of one
    // reading: empty is a state the card draws as a blank, and 0 °C is a claim about hardware.
    let missing = std::env::temp_dir().join("cleanux-phase22b-no-such-thermal-tree");
    let _ = std::fs::remove_dir_all(&missing);

    let zones = read_zones(&missing);
    assert!(zones.is_empty());
    assert!(readable_zones(&zones).is_empty());
    assert!(highest_cpu_zone(&zones).is_none());
}

#[test]
fn an_empty_thermal_directory_reports_nothing_either() {
    let thermal = Thermal::new("empty");

    assert!(read_zones(thermal.path()).is_empty());
}

#[test]
fn the_cpu_package_is_the_first_temperature_shown() {
    // The headline reading must not move. `temperature` names one zone; `temperatures` is the
    // full row, and the first entry has to be that same zone or the card contradicts itself.
    let thermal = Thermal::new("cpu-first");
    thermal
        .zone("thermal_zone0", "acpitz", "45000")
        .zone("thermal_zone1", "nvme", "38500")
        .zone("thermal_zone2", "x86_pkg_temp", "62000");

    let zones = read_zones(thermal.path());
    let readable = readable_zones(&zones);
    let headline = highest_cpu_zone(&zones).expect("a cpu zone is present");

    assert_eq!(readable.first(), Some(&headline));
    assert_eq!(
        readable
            .iter()
            .map(|(label, _, _)| label.as_str())
            .collect::<Vec<_>>(),
        ["x86_pkg_temp", "acpitz", "nvme"]
    );
}

#[test]
fn the_zones_after_the_cpu_keep_the_order_they_were_read_in() {
    let thermal = Thermal::new("tail-order");
    thermal
        .zone("thermal_zone0", "nvme", "38000")
        .zone("thermal_zone1", "coretemp_cpu", "60000")
        .zone("thermal_zone2", "acpitz", "45000")
        .zone("thermal_zone3", "BAT0", "31000");

    let readable = readable_zones(&read_zones(thermal.path()));

    assert_eq!(
        readable
            .iter()
            .map(|(label, _, _)| label.as_str())
            .collect::<Vec<_>>(),
        ["coretemp_cpu", "nvme", "acpitz", "BAT0"]
    );
}

#[test]
fn a_temperature_that_does_not_parse_is_dropped_not_reported_as_zero() {
    let thermal = Thermal::new("unparseable");
    thermal
        .zone("thermal_zone0", "x86_pkg_temp", "58000")
        .zone("thermal_zone1", "flaky", "N/A");

    let readable = readable_zones(&read_zones(thermal.path()));

    assert_eq!(readable.len(), 1, "an unreadable zone was reported anyway");
    assert_eq!(readable[0].0, "x86_pkg_temp");
}

#[test]
fn millidegrees_become_degrees() {
    let thermal = Thermal::new("degrees");
    thermal.zone("thermal_zone0", "x86_pkg_temp", "54300");

    let readable = readable_zones(&read_zones(thermal.path()));

    assert!((readable[0].1 - 54.3).abs() < 0.01, "{readable:?}");
}

/// Phase 31J — the five fields the Home telemetry overhaul added to [`SystemVitals`] serialize
/// under the field names the frontend's `types.ts` expects, and round-trip their `None`/empty
/// states without inventing a value the poll never measured.
///
/// `vitals()`, the function that actually assembles a live [`SystemVitals`], is a private
/// helper that reads absolute paths under `/proc` and `/sys` directly rather than through an
/// injectable root, so it cannot be driven from an integration test without changing that
/// function's signature — out of scope for this phase. What *is* tested here, honestly: the
/// wire shape. `SystemVitals` and every new type nested inside it are `pub` with `Serialize`
/// derived, so a value built by hand and serialized through `serde_json` proves the JSON keys,
/// nesting and enum casing the frontend deserializes against — the same guarantee the existing
/// thermal-zone tests in this file establish for `Temperature`, just for the newer fields.
fn sample_vitals(
    cpu_model_name: Option<&str>,
    nr_threads: Option<u32>,
    top_by_memory: Option<TopProcess>,
    network_interface: Option<NetworkInterfaceInfo>,
) -> SystemVitals {
    SystemVitals {
        summary: SystemSummary {
            memory_total_kilobytes: 16_000_000,
            memory_available_kilobytes: 10_000_000,
            swap_total_kilobytes: 0,
            swap_used_kilobytes: 0,
            memory_cached_kilobytes: 4_000_000,
            memory_free_kilobytes: 2_000_000,
            load_average: [0.5, 0.4, 0.3],
            core_count: 4,
            nr_threads,
        },
        cpu_overall_percent: Some(12.0),
        cpu_per_core_percent: vec![Some(10.0), Some(15.0)],
        temperature: None,
        temperatures: Vec::new(),
        network: None,
        disk_io: None,
        cpu_frequency_ghz: None,
        cpu_model_name: cpu_model_name.map(str::to_string),
        task_summary: TaskSummary {
            process_count: 180,
            top_by_memory,
        },
        network_interface,
        has_baseline: true,
    }
}

#[test]
fn cpu_model_name_serializes_under_the_field_name_the_frontend_reads() {
    let json = serde_json::to_value(sample_vitals(Some("Test CPU"), None, None, None))
        .expect("SystemVitals serializes");

    assert_eq!(json["cpu_model_name"], "Test CPU");
}

#[test]
fn a_missing_cpu_model_name_serializes_as_null_not_an_empty_string() {
    let json = serde_json::to_value(sample_vitals(None, None, None, None))
        .expect("SystemVitals serializes");

    assert!(json["cpu_model_name"].is_null());
}

#[test]
fn nr_threads_rides_inside_summary_and_a_missing_reading_is_null_not_zero() {
    let with_threads = serde_json::to_value(sample_vitals(None, Some(742), None, None))
        .expect("SystemVitals serializes");
    assert_eq!(with_threads["summary"]["nr_threads"], 742);

    let without = serde_json::to_value(sample_vitals(None, None, None, None))
        .expect("SystemVitals serializes");
    assert!(without["summary"]["nr_threads"].is_null());
}

#[test]
fn task_summary_carries_process_count_and_the_busiest_process_by_memory() {
    let top = TopProcess {
        name: "firefox".to_string(),
        memory_kilobytes: 2_048_000,
    };
    let json = serde_json::to_value(sample_vitals(None, None, Some(top), None))
        .expect("SystemVitals serializes");

    assert_eq!(json["task_summary"]["process_count"], 180);
    assert_eq!(json["task_summary"]["top_by_memory"]["name"], "firefox");
    assert_eq!(
        json["task_summary"]["top_by_memory"]["memory_kilobytes"],
        2_048_000
    );
}

#[test]
fn no_process_answered_memory_reads_top_by_memory_is_null_not_a_fabricated_entry() {
    let json = serde_json::to_value(sample_vitals(None, None, None, None))
        .expect("SystemVitals serializes");

    assert!(json["task_summary"]["top_by_memory"].is_null());
    // process_count is still real even when nothing could be sized for memory.
    assert_eq!(json["task_summary"]["process_count"], 180);
}

#[test]
fn network_interface_serializes_name_and_a_snake_case_kind() {
    let wifi = NetworkInterfaceInfo {
        name: "wlan0".to_string(),
        kind: IfaceKindWire::Wifi,
    };
    let json = serde_json::to_value(sample_vitals(None, None, None, Some(wifi)))
        .expect("SystemVitals serializes");

    assert_eq!(json["network_interface"]["name"], "wlan0");
    assert_eq!(json["network_interface"]["kind"], "wifi");

    let ethernet = NetworkInterfaceInfo {
        name: "eth0".to_string(),
        kind: IfaceKindWire::Ethernet,
    };
    let json = serde_json::to_value(sample_vitals(None, None, None, Some(ethernet)))
        .expect("SystemVitals serializes");
    assert_eq!(json["network_interface"]["kind"], "ethernet");
}

#[test]
fn no_interface_has_moved_a_byte_and_no_history_exists_serializes_as_null() {
    let json = serde_json::to_value(sample_vitals(None, None, None, None))
        .expect("SystemVitals serializes");

    assert!(json["network_interface"].is_null());
}

#[test]
fn a_machine_with_no_cpu_zone_still_reports_what_it_measures() {
    // An ARM board or a container may expose only a board sensor. Reporting the zones it does
    // have is more useful than reporting none because none of them is a CPU.
    let thermal = Thermal::new("no-cpu-zone");
    thermal
        .zone("thermal_zone0", "nvme", "38000")
        .zone("thermal_zone1", "BAT0", "31000");

    let readable = readable_zones(&read_zones(thermal.path()));

    assert_eq!(
        readable
            .iter()
            .map(|(label, _, _)| label.as_str())
            .collect::<Vec<_>>(),
        ["nvme", "BAT0"]
    );
}
