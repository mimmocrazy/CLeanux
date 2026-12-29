//! Prints what the app would show on this machine: one line per item, fields separated by tabs.
//!
//! `real_scans` runs every read-only scan; `real_scans plan <apt|dnf> <package>` prints the
//! packages an uninstall would ask to confirm. `smoke-test-actions.sh` and
//! `smoke-test-booted.sh` compare it with what the package managers say themselves.
//! Nothing here changes anything.

use std::path::Path;

use cleanux_cleanup::{scan_apt_archives, scan_dnf_cache, scan_pacman_cache, CleanupItem};
use cleanux_docker::DockerClient;
use cleanux_flatpak::Installation;
use cleanux_startup::Scope;
use cleanux_updates::removal::{plan_apt_removal, plan_dnf_removal};
use cleanux_updates::UpdateReport;

fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    match arguments.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        [] => {
            updates(&cleanux_updates::scan());
            applications();
            flatpak();
            cleaner();
            snap();
            startup();
            docker();
            sockets();
        }
        ["plan", manager, name] => {
            let plan = match manager {
                "apt" => plan_apt_removal(name),
                _ => plan_dnf_removal(name, cleanux_protocol::is_dnf_protected),
            };
            match plan {
                Ok(plan) => {
                    line("plan", &plan.packages);
                    if let Some(reason) = plan.blocked {
                        line("blocked", &[reason]);
                    }
                }
                Err(reason) => line("error", &["plan".to_string(), reason]),
            }
        }
        _ => panic!("usage: real_scans [plan <apt|dnf> <package>]"),
    }
}

fn line(kind: &str, fields: &[String]) {
    println!("{kind}\t{}", fields.join("\t").replace('\n', " "));
}

fn size(bytes: Option<u64>) -> String {
    bytes.map_or("unknown".to_string(), |bytes| bytes.to_string())
}

fn error(source: &str, reason: Option<&String>) {
    if let Some(reason) = reason {
        line("error", &[source.to_string(), reason.clone()]);
    }
}

fn updates(report: &UpdateReport) {
    for (source, upgrades, reason) in [
        ("apt", &report.apt, &report.apt_error),
        ("dnf", &report.dnf, &report.dnf_error),
        ("pacman", &report.pacman, &report.pacman_error),
    ] {
        error(source, reason.as_ref());
        for upgrade in upgrades {
            line(
                "upgrade",
                &[upgrade.name.clone(), upgrade.to_version.clone()],
            );
        }
    }
    error("snap", report.snap_error.as_ref());
    for update in &report.snaps {
        line("snap-update", std::slice::from_ref(&update.name));
    }
    error("flatpak", report.flatpak_error.as_ref());
    for update in &report.flatpaks {
        line("flatpak-update", std::slice::from_ref(&update.reference));
    }
}

fn applications() {
    let mut apps = cleanux_dpkg::scan_installed_apps();
    apps.extend(cleanux_dnf::scan_installed_apps());
    apps.extend(cleanux_pacman::scan_installed_apps());
    for app in apps {
        let size = app.size_bytes.to_string();
        line("app", &[app.package_name, app.version, size]);
    }
}

fn flatpak() {
    if !cleanux_flatpak::flatpak_available() {
        return;
    }
    for installation in [Installation::System, Installation::User] {
        match cleanux_flatpak::list_installed_apps(installation) {
            Ok(apps) => {
                for app in apps {
                    line("flatpak-app", &[app.app_id, app.name, size(app.size_bytes)]);
                }
            }
            Err(reason) => error("flatpak", Some(&reason)),
        }
    }
    let unused = cleanux_flatpak::scan_unused().expect("flatpak answers");
    for runtime in unused.system.iter().chain(&unused.user) {
        line(
            "flatpak-unused",
            &[runtime.display_ref(), size(runtime.size_bytes)],
        );
    }
}

fn cleaner() {
    let cached = |items: Vec<CleanupItem>| {
        for item in items {
            let path = item.path.display().to_string();
            line("cached", &[path, item.size_bytes.to_string()]);
        }
    };
    cached(scan_apt_archives(Path::new(
        cleanux_protocol::APT_ARCHIVES_ROOT,
    )));
    cached(scan_dnf_cache(Path::new(cleanux_protocol::DNF_CACHE_ROOT)));
    cached(scan_pacman_cache(Path::new(
        cleanux_protocol::PACMAN_CACHE_ROOT,
    )));
    for package in cleanux_dpkg::scan_residual_packages(
        Path::new(cleanux_dpkg::DPKG_STATUS_PATH),
        Path::new(cleanux_dpkg::DPKG_INFO_DIR),
    ) {
        line("residual", &[package.selector]);
    }
}

fn snap() {
    if !cleanux_snap::snap_available() {
        return;
    }
    let body = cleanux_snap::query_snapd(Path::new(cleanux_snap::SNAPD_SOCKET_PATH));
    let all = match body.and_then(|body| cleanux_snap::parse_snapd_snaps(&body)) {
        Ok(all) => all,
        Err(reason) => return error("snap", Some(&reason)),
    };
    for snap in all.iter().filter(|snap| snap.is_active) {
        line("snap", &[snap.name.clone(), snap.size_bytes.to_string()]);
    }
    for old in cleanux_snap::disabled_revisions(&all) {
        line("snap-old", &[old.selector]);
    }
}

fn startup() {
    if !Path::new("/run/systemd/system").exists() {
        return;
    }
    match cleanux_startup::scan_units(Scope::System) {
        Ok(units) => {
            for unit in units {
                let state = format!("{:?}", unit.state).to_lowercase();
                let time = unit.activation_ms.map_or("unknown", |_| "timed");
                line("unit", &[unit.id, state, time.to_string()]);
            }
        }
        Err(reason) => error("systemd", Some(&reason)),
    }
}

fn docker() {
    let Some(client) = DockerClient::discover() else {
        return;
    };
    match client.containers() {
        Ok((containers, unreadable)) => {
            line("containers-unreadable", &[unreadable.to_string()]);
            for container in containers {
                let state = format!("{:?}", container.state).to_lowercase();
                line("container", &[container.name, state]);
            }
        }
        Err(reason) => error("docker", Some(&reason.to_string())),
    }
    match client.reclaimable() {
        Ok(found) => {
            for image in found.images {
                line("image-unused", &[image.tags.join(",")]);
            }
            for volume in found.volumes {
                line("volume-unused", &[volume.name, size(volume.size_bytes)]);
            }
        }
        Err(reason) => error("docker", Some(&reason.to_string())),
    }
}

fn sockets() {
    let Ok(text) = std::fs::read_to_string("/proc/net/tcp") else {
        return error("sockets", Some(&"/proc/net/tcp is unreadable".to_string()));
    };
    for socket in cleanux_net::parse_proc_net(&text, cleanux_net::Protocol::Tcp) {
        if socket.is_listening() {
            line(
                "port",
                &[socket.local.port().to_string(), socket.inode.to_string()],
            );
        }
    }
}
