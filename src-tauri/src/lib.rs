//! The `CLeanux` app backend.
//!
//! This process **always runs unprivileged**. It never performs elevated operations
//! itself: when one is needed it builds a typed [`cleanux_protocol::Action`] and hands it
//! to `cleanux-helper` through polkit.

// Every #[tauri::command] handler in this crate takes its arguments by value (String,
// Vec<T>, tauri::State<T>, ...) because that is what the IPC layer deserializes into and
// what tauri::generate_handler! requires of them — there is no borrowed data for a command
// signature to reference. Pedantic clippy sees each handler body only ever borrowing the
// argument and suggests taking a reference instead, which does not apply to the crate's
// actual entry points; allowed crate-wide rather than on 70+ individual functions.
#![allow(clippy::needless_pass_by_value)]

use std::sync::Arc;

use tauri::{Manager, WindowEvent};

mod apps;
mod bigfiles;
mod blocking;
mod cleanup;
mod devcache;
// `pub` so `tests/phase-42/disk_dpkg_honest_failures.rs` can call `list_filesystems_at` against
// a temporary mount table, for the same reason as `preferences` and `vitals` below.
pub mod disk;
mod distro;
mod docker;
// `pub` for the same reason as `disk`: `scan_residual_configs_at` against a temporary status file.
pub mod dpkg;
mod helper;
mod helper_version;
mod leftovers;
// `pub` for the same reason as `disk`: `tests/phase-75/links.rs` checks what can be opened.
pub mod links;
mod network;
mod packages;
mod paths;
// `pub` only so `tests/phase-21d/preferences.rs` can reach `Preferences::sanitised` and the zoom
// bounds. This crate is the app's own library target; nothing else links it.
pub mod preferences;
mod processes;
mod startup;
mod updates;
// `pub` for the same reason as `preferences`: `tests/phase-22b/vitals.rs` reads a fixture
// `/sys/class/thermal` tree through `read_zones`, which is the only way to test the walk
// without the real machine's sensors deciding the result.
pub mod vitals;

/// # Panics
///
/// Panics if the Tauri application fails to start — there is no window yet to show the
/// failure in, so the process aborts instead of limping on without one.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Every managed state is wrapped in an Arc so a command can clone a handle to it and hand
    // that clone to `spawn_blocking`. A `tauri::State<'_, T>` is a borrow of the application,
    // and a borrow cannot outlive the command that took it — but the closure doing the work
    // must, because the whole point of Phase 20 is that the command returns to the event loop
    // while the work continues elsewhere. See `blocking.rs`.
    tauri::Builder::default()
        // Phase 39A — the window opens at the size the user last left it, not at the size the
        // config file declares. Done here rather than in the frontend because the size has to
        // be right before the first paint: a window that grows a moment after it appears is
        // the flash this was meant to remove, not a smaller version of it.
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                preferences::restore_window_geometry(&window);
            }
            Ok(())
        })
        // ...and is written back on close. `CloseRequested` rather than every `Resized`: one
        // write per session instead of one per pixel dragged, with no debounce to get wrong.
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, WindowEvent::CloseRequested { .. }) {
                preferences::remember_window_geometry(window);
            }
        })
        // CPU usage is a rate, so the previous reading has to outlive a single command.
        .manage(Arc::new(processes::ProcessState::new()))
        // Disk I/O is a rate too, and needs its own previous reading.
        .manage(Arc::new(network::NetworkState::new()))
        // One walk produces one tree, and the tree stays here: drilling down reads memory.
        .manage(Arc::new(disk::DiskState::new()))
        // Live log and stats streams outlive a single command, and each needs a way to be stopped.
        .manage(Arc::new(docker::DockerState::new()))
        // CPU/network/disk are all rates the Home dashboard polls, each needing its own
        // previous reading.
        .manage(Arc::new(vitals::VitalsState::new()))
        // Phase 41 — one snapshot per cleanup category, so a delete can be confined to what a
        // scan actually found rather than to `$HOME` at large. See `cleanup::CleanupState`.
        .manage(Arc::new(cleanup::CleanupState::new()))
        .invoke_handler(tauri::generate_handler![
            apps::scan_installed_apps,
            apps::scan_brew_apps,
            apps::preview_uninstall,
            apps::uninstall_apt_package,
            apps::uninstall_snap,
            apps::uninstall_flatpak_user,
            apps::uninstall_flatpak_system,
            apps::uninstall_dnf_package,
            apps::uninstall_pacman_package,
            apps::uninstall_brew_package,
            processes::list_applications,
            processes::started_at_epoch,
            processes::terminate_process,
            preferences::load_preferences,
            preferences::save_preferences,
            links::open_link,
            cleanup::scan_cleanup,
            cleanup::delete_cleanup_items,
            devcache::scan_dev_caches,
            leftovers::scan_leftover_app_data,
            leftovers::unread_app_sources,
            bigfiles::scan_large_files,
            dpkg::scan_residual_configs,
            dpkg::purge_residual_configs,
            distro::detect_distro,
            packages::package_managers_available,
            packages::scan_snap_revisions,
            packages::scan_flatpak_unused,
            packages::scan_brew_cleanup,
            packages::clean_brew,
            packages::remove_snap_revisions,
            packages::clean_flatpak_user,
            packages::clean_flatpak_system,
            startup::startup_available,
            startup::scan_startup,
            startup::set_autostart_enabled,
            startup::set_user_unit,
            startup::set_system_unit,
            updates::updates_available,
            updates::scan_updates,
            updates::preview_upgrade,
            updates::refresh_apt_index,
            updates::upgrade_apt_all,
            updates::upgrade_apt_selected,
            updates::refresh_snaps,
            updates::update_flatpak_user,
            updates::update_flatpak_system,
            updates::refresh_dnf_index,
            updates::upgrade_dnf_all,
            updates::upgrade_dnf_selected,
            updates::refresh_pacman_index,
            updates::upgrade_pacman_all,
            updates::update_system_image,
            updates::refresh_brew_index,
            updates::preview_brew_upgrade,
            updates::upgrade_brew,
            docker::docker_status,
            docker::set_docker_service_active,
            docker::list_containers,
            docker::start_container,
            docker::stop_container,
            docker::restart_container,
            docker::remove_container,
            docker::preview_stack_action,
            docker::stack_action,
            docker::container_environment,
            docker::reveal_container_environment,
            docker::scan_docker_cleanup,
            docker::remove_docker_items,
            docker::prune_docker_build_cache,
            docker::follow_container_logs,
            docker::follow_container_stats,
            docker::stop_container_stream,
            network::scan_sockets,
            network::identify_sockets,
            network::process_metrics,
            disk::list_filesystems,
            disk::scan_disk,
            disk::last_disk_scan,
            disk::cancel_disk_scan,
            disk::disk_scan_progress,
            disk::disk_children,
            disk::delete_disk_items,
            vitals::system_vitals,
            vitals::drop_page_cache
        ])
        .run(tauri::generate_context!())
        .expect("failed to start the CLeanux application");
}
