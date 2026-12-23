//! CPU temperature, from the thermal zones the kernel exposes under
//! `/sys/class/thermal/thermal_zone*/`.
//!
//! Every zone under that tree reports *some* device's temperature — the CPU package, a GPU,
//! an NVMe drive, a battery — but the kernel gives no reliable, portable way to tell which is
//! which beyond the free-text `type` file. This module picks the zone most likely to be the
//! CPU package out of whatever the caller already read; it does no filesystem I/O itself,
//! matching this crate's io-at-the-edge style (see [`crate::system::parse_summary`]).

/// Picks the CPU package's thermal zone out of every zone the caller read.
///
/// `zones` is `(type, temp, ceiling)` triples in whatever order the caller walked the directory
/// in — each holds the *raw contents* of that zone's `type` and `temp` files (temp in
/// millidegrees Celsius, as the kernel writes it) plus a ceiling the caller already derived from
/// that zone's trip points. The ceiling passes through unexamined: picking a zone says nothing
/// about how hot it is allowed to get. Prefers a zone whose type mentions "cpu" or is
/// `x86_pkg_temp` (the common label for the package sensor on x86); falls back to the first zone
/// in the list when no such zone exists, since some hardware exposes only one sensor and it may
/// be labelled with something else entirely.
///
/// Returns `None` when there is nothing to report — no zones at all (common on VMs, which
/// often have no thermal driver loaded), or the chosen zone's temperature file does not
/// parse. Never a fabricated number; the UI shows a dash for either case.
#[must_use]
pub fn highest_cpu_zone(
    zones: &[(String, String, Option<i32>)],
) -> Option<(String, f32, Option<i32>)> {
    let (zone_type, temp, ceiling) = zones
        .iter()
        .find(|(zone_type, _, _)| is_cpu_zone(zone_type))
        .or_else(|| zones.first())?;

    let celsius = parse_millidegrees(temp)?;
    Some((zone_type.trim().to_string(), celsius, *ceiling))
}

/// Every zone that reports a number, CPU zones first and each group in the caller's read order.
///
/// [`highest_cpu_zone`] answers "what is the one temperature to put in the headline". This
/// answers "what else does this machine measure" — an NVMe drive at 68 °C and a battery at 31 °C
/// are worth showing next to the package reading, and the kernel was already asked for them.
///
/// CPU zones come first so that the first element is the same zone the headline names; within
/// each group the caller's order is preserved, which is why the caller is expected to have
/// walked the directory in a stable order rather than whatever `read_dir` returned.
///
/// A zone whose `temp` file does not parse is dropped rather than reported as zero. An empty
/// result is an honest blank: a VM with no thermal driver measures nothing, and a card that
/// invents 0 °C for it is worse than one that shows nothing at all.
#[must_use]
pub fn readable_zones(zones: &[(String, String, Option<i32>)]) -> Vec<(String, f32, Option<i32>)> {
    let (cpu, other): (Vec<_>, Vec<_>) = zones
        .iter()
        .partition(|(zone_type, _, _)| is_cpu_zone(zone_type));

    cpu.into_iter()
        .chain(other)
        .filter_map(|(zone_type, temp, ceiling)| {
            Some((
                zone_type.trim().to_string(),
                parse_millidegrees(temp)?,
                *ceiling,
            ))
        })
        .collect()
}

fn is_cpu_zone(zone_type: &str) -> bool {
    let lower = zone_type.trim().to_ascii_lowercase();
    lower.contains("cpu") || lower == "x86_pkg_temp"
}

fn parse_millidegrees(raw: &str) -> Option<f32> {
    let millidegrees: i64 = raw.trim().parse().ok()?;
    // Millidegrees on real hardware stay well within a few hundred thousand — nowhere near
    // where an f32 cast would lose precision that matters for a one-decimal display.
    #[allow(clippy::cast_precision_loss)]
    Some(millidegrees as f32 / 1000.0)
}
