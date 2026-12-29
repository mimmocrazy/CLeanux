//! The system itself, on Silverblue and Bluefin: one image, replaced whole at a restart.
//!
//! There are no packages to upgrade there. `rpm-ostree status --json` says which image is
//! running and which one the next restart starts; it answers an ordinary user. Downloading a
//! newer image is `rpm-ostree upgrade`, run as the user: rpm-ostree's own service does the work
//! and asks for a password if its policy wants one, so our helper has no part in it. The image
//! in use is never touched, and nothing here restarts the machine.

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::run;

const RPM_OSTREE: &str = "/usr/bin/rpm-ostree";
const SYSTEMCTL: &str = "/usr/bin/systemctl";

/// The timers that download a new image without being asked: Bluefin's own, then bootc's.
const AUTOMATIC_TIMERS: [&str; 2] = ["uupd.timer", "bootc-fetch-apply-updates.timer"];
/// rpm-ostree's timer downloads only if its configuration says so.
const RPM_OSTREE_TIMER: &str = "rpm-ostreed-automatic.timer";
const RPM_OSTREE_CONF: &str = "/etc/rpm-ostreed.conf";

/// What the System tab shows.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SystemImage {
    /// `bluefin:stable`, or the branch on an older Silverblue: `fedora/45/x86_64/silverblue`.
    pub name: String,
    /// The version running now. Empty when the image does not state one.
    pub running: String,
    /// The version the next restart starts, when it is not the one running.
    pub ready: Option<String>,
    /// A newer version rpm-ostree has seen and not downloaded.
    pub offered: Option<String>,
    /// rpm-ostree is already working on something.
    pub busy: bool,
    /// The machine downloads new images by itself.
    pub automatic: bool,
}

#[must_use]
pub fn system_image_available() -> bool {
    cleanux_distro::image_based() && Path::new(RPM_OSTREE).is_file()
}

/// Reads `rpm-ostree status --json`. `automatic` is not in there: [`scan_system_image`] adds it.
///
/// # Errors
///
/// Returns an error if the text is not that JSON, or no deployment is marked as running.
pub fn parse_status(json: &str) -> Result<SystemImage, String> {
    let status: Value = serde_json::from_str(json)
        .map_err(|e| format!("could not read rpm-ostree's answer: {e}"))?;
    let deployments = status["deployments"]
        .as_array()
        .map_or(&[][..], Vec::as_slice);
    let running = deployments
        .iter()
        .find(|deployment| deployment["booted"] == true)
        .ok_or("rpm-ostree did not say which system is running")?;

    // They are listed in boot order: the first is the one the next restart starts.
    let next = &deployments[0];
    let ready = (next["booted"] != true).then(|| version(next));

    let offered = &status["cached-update"];
    let known = |update: &Value| {
        deployments.iter().any(|deployment| {
            ["checksum", "base-checksum"]
                .iter()
                .any(|key| deployment[key].is_string() && deployment[key] == update["checksum"])
        })
    };

    Ok(SystemImage {
        name: image_name(running),
        running: version(running),
        ready,
        offered: (offered.is_object() && !known(offered)).then(|| version(offered)),
        busy: !status["transaction"].is_null(),
        automatic: false,
    })
}

fn version(deployment: &Value) -> String {
    deployment["version"]
        .as_str()
        .unwrap_or_default()
        .to_string()
}

/// The last part of `ostree-image-signed:docker://ghcr.io/ublue-os/bluefin:stable`, or the
/// branch in `fedora:fedora/45/x86_64/silverblue`.
fn image_name(deployment: &Value) -> String {
    if let Some(image) = deployment["container-image-reference"].as_str() {
        let image = image.split_once('@').map_or(image, |(image, _)| image);
        return image.rsplit('/').next().unwrap_or(image).to_string();
    }
    let origin = deployment["origin"].as_str().unwrap_or_default();
    origin
        .split_once(':')
        .map_or(origin, |(_, branch)| branch)
        .to_string()
}

/// Whether `systemctl is-enabled` names an enabled unit: one state a line, in the order asked.
#[must_use]
pub fn any_enabled(states: &str) -> bool {
    states.lines().any(|state| state.trim() == "enabled")
}

/// Whether rpm-ostree's timer, when it is on, does more than look.
#[must_use]
pub fn downloads_by_itself(conf: &str) -> bool {
    conf.lines()
        .filter_map(|line| line.split_once('='))
        .any(|(key, value)| {
            key.trim() == "AutomaticUpdatePolicy" && matches!(value.trim(), "stage" | "apply")
        })
}

fn automatic() -> bool {
    // `is-enabled` exits non-zero when any unit is off or missing: only its lines matter.
    let enabled = |units: &[&str]| {
        cleanux_command::system_command(SYSTEMCTL)
            .arg("is-enabled")
            .args(units)
            .env("LC_ALL", "C")
            .output()
            .is_ok_and(|output| any_enabled(&String::from_utf8_lossy(&output.stdout)))
    };
    enabled(&AUTOMATIC_TIMERS)
        || (std::fs::read_to_string(RPM_OSTREE_CONF).is_ok_and(|conf| downloads_by_itself(&conf))
            && enabled(&[RPM_OSTREE_TIMER]))
}

/// # Errors
///
/// Returns an error if `rpm-ostree` cannot be run or its answer cannot be read.
pub fn scan_system_image() -> Result<SystemImage, String> {
    let mut image = parse_status(&run(RPM_OSTREE, &["status", "--json"])?)?;
    image.automatic = automatic();
    Ok(image)
}

/// Looks for a newer image and downloads it, ready for the next restart.
///
/// # Errors
///
/// Returns an error if `rpm-ostree` cannot be run or refuses: no network, or no permission.
pub fn download_system_image() -> Result<String, String> {
    run(RPM_OSTREE, &["upgrade"])?;
    // What it printed is for a terminal; what is true afterwards is in its status.
    Ok(match scan_system_image()?.ready {
        Some(_) => "The new version is ready. Restart when you like to start using it.",
        None => "The system is already up to date.",
    }
    .to_string())
}
