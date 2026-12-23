//! Phase 22B — the stored polling interval.
//!
//! `VITALS_POLL_MS` used to be a constant in `HomeView.svelte`: 1.5 s, chosen once, for everyone.
//! It is now a control in the Home header and a value in `preferences.json`, which means it
//! arrives from a file a person can edit — and a `1` in that file puts a `/proc` sweep and an IPC
//! round trip on a 1 ms timer for as long as the window is open.
//!
//! So it is clamped **on read as well as on write**, exactly like `ui_scale` in 21D and for the
//! same reason: clamping on write alone protects only the values this app wrote, which are the
//! ones that were never in danger.
//!
//! `0` is the one value outside the range that passes through untouched. It is not a slow
//! interval, it is *paused* — a state the dashboard has, with the last reading and its timestamp
//! still on screen.
//!
//! Every test that touches the filesystem points `XDG_CONFIG_HOME` at a temporary directory, so
//! the real `~/.config/cleanux/preferences.json` is never read and never written. The variable is
//! process-wide, so those tests take a lock, exactly as `tests/phase-21d/preferences.rs` does.

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};

use cleanux_lib::preferences::{
    load_preferences, save_preferences, Preferences, DEFAULT_BIG_FILE_THRESHOLD_BYTES,
    DEFAULT_VITALS_POLL_MS, MAX_BIG_FILE_THRESHOLD_BYTES, MAX_VITALS_POLL_MS,
    MIN_BIG_FILE_THRESHOLD_BYTES, MIN_VITALS_POLL_MS,
};

/// One environment, one test at a time.
fn env_lock() -> MutexGuard<'static, ()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// A temporary config directory, with `XDG_CONFIG_HOME` pointed at it for the test's lifetime.
struct Config {
    root: PathBuf,
    _guard: MutexGuard<'static, ()>,
}

impl Config {
    fn new(name: &str) -> Self {
        let guard = env_lock();
        let root = std::env::temp_dir().join(format!(
            "cleanux-phase22b-{name}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("config root");

        std::env::set_var("XDG_CONFIG_HOME", &root);

        Self {
            root,
            _guard: guard,
        }
    }

    fn file(&self) -> PathBuf {
        self.root.join("cleanux").join("preferences.json")
    }

    /// Writes the preferences file by hand, the way a user with an editor would.
    fn write(&self, body: &str) {
        std::fs::create_dir_all(self.root.join("cleanux")).expect("app config dir");
        std::fs::write(self.file(), body).expect("write preferences");
    }

    fn read(&self) -> String {
        std::fs::read_to_string(self.file()).expect("read preferences")
    }

    fn load(&self) -> Preferences {
        tauri::async_runtime::block_on(load_preferences())
    }

    fn save(&self, preferences: Preferences) {
        tauri::async_runtime::block_on(save_preferences(preferences)).expect("save preferences");
    }
}

impl Drop for Config {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
        std::env::remove_var("XDG_CONFIG_HOME");
    }
}

#[test]
fn the_default_is_calm() {
    // Five seconds, not the 1.5 s Phase 14 shipped. A trace that redraws faster than it can be
    // read is decoration, and the user asked for the graphs to stop flickering.
    assert_eq!(Preferences::default().vitals_poll_ms, 5_000);
    assert_eq!(DEFAULT_VITALS_POLL_MS, 5_000);
}

#[test]
fn an_interval_survives_a_round_trip() {
    let config = Config::new("round-trip");

    config.save(Preferences {
        vitals_poll_ms: 2_000,
        ..Preferences::default()
    });

    assert_eq!(config.load().vitals_poll_ms, 2_000);
}

#[test]
fn pause_survives_a_round_trip_as_pause() {
    let config = Config::new("pause");

    config.save(Preferences {
        vitals_poll_ms: 0,
        ..Preferences::default()
    });

    // Not clamped up to the minimum. A dashboard the user paused must still be paused after a
    // restart, or the control does nothing that lasts.
    assert_eq!(config.load().vitals_poll_ms, 0);
}

#[test]
fn an_interval_too_short_to_run_is_clamped_on_read() {
    let config = Config::new("too-short");

    // The value that motivated the clamp: a `/proc` sweep and an IPC round trip, every
    // millisecond, for as long as the window is open.
    config.write(r#"{"vitals_poll_ms": 1}"#);

    assert_eq!(config.load().vitals_poll_ms, MIN_VITALS_POLL_MS);
}

#[test]
fn an_interval_longer_than_a_minute_is_clamped_on_read() {
    let config = Config::new("too-long");

    // Past a minute the card is showing history, not vitals, and the timestamp under a frozen
    // figure stops being reassuring. Pause is the honest way to ask for that.
    config.write(r#"{"vitals_poll_ms": 86400000}"#);

    assert_eq!(config.load().vitals_poll_ms, MAX_VITALS_POLL_MS);
}

#[test]
fn an_out_of_range_interval_is_clamped_on_write_too() {
    let config = Config::new("clamp-on-write");

    config.save(Preferences {
        vitals_poll_ms: 5,
        ..Preferences::default()
    });

    // Not merely clamped when it comes back: the file on disk does not hold the bad value, so a
    // future reader — including a human opening it in an editor — never sees one.
    assert!(
        config.read().contains("1000"),
        "the file kept an interval the app will not run a timer at: {}",
        config.read()
    );
    assert_eq!(config.load().vitals_poll_ms, MIN_VITALS_POLL_MS);
}

#[test]
fn every_interval_the_control_offers_round_trips_unchanged() {
    // The control offers 1 s, 2 s, 5 s and Pause. If any of them were clamped, that button would
    // silently do something other than what it says.
    let config = Config::new("offered");

    for milliseconds in [0, 1_000, 2_000, 5_000] {
        config.save(Preferences {
            vitals_poll_ms: milliseconds,
            ..Preferences::default()
        });
        assert_eq!(
            config.load().vitals_poll_ms,
            milliseconds,
            "{milliseconds} ms did not survive"
        );
    }
}

#[test]
fn a_preferences_file_written_before_this_phase_still_loads() {
    let config = Config::new("older-file");

    // Exactly what Phase 21D wrote: a `ui_scale` but no `vitals_poll_ms`. `#[serde(default)]` on
    // the struct is what makes this work, and losing every other setting on upgrade would be a
    // far worse bug than the flicker this phase set out to fix.
    config.write(
        r#"{
            "refresh_seconds": 5,
            "sort_column": "cpu",
            "sort_descending": false,
            "show_system": true,
            "system_overrides": { "desktop:example": true },
            "onboarding_completed": true,
            "ui_scale": 1.25
        }"#,
    );

    let loaded = config.load();

    assert_eq!(loaded.vitals_poll_ms, DEFAULT_VITALS_POLL_MS);
    assert_eq!(loaded.ui_scale, 1.25);
    assert_eq!(loaded.refresh_seconds, 5);
    assert_eq!(loaded.sort_column, "cpu");
    assert!(loaded.show_system);
    // Phase 25C's field did not exist when this file was written either.
    assert_eq!(
        loaded.big_files_min_size_bytes,
        DEFAULT_BIG_FILE_THRESHOLD_BYTES
    );
}

#[test]
fn the_two_clamps_do_not_interfere() {
    // `sanitised()` now touches two fields. A test for each in isolation would not catch one of
    // them overwriting the other's value on the way through.
    let sane = Preferences {
        ui_scale: 40.0,
        vitals_poll_ms: 2_000,
        ..Preferences::default()
    }
    .sanitised();

    assert_eq!(sane.ui_scale, 1.5);
    assert_eq!(sane.vitals_poll_ms, 2_000);
}

#[test]
fn the_bounds_are_the_ones_the_control_steps_through() {
    // The buttons live in `src/lib/HomeView.svelte`. If the two ever disagree, an offered
    // interval stops round-tripping — see the test above, which is the one that would fail.
    assert_eq!(MIN_VITALS_POLL_MS, 1_000);
    assert_eq!(MAX_VITALS_POLL_MS, 60_000);
}

// Phase 25C. `big_files_min_size_bytes`, clamped on read as well as on write for the same
// reason `vitals_poll_ms` is: the file is hand-editable, and a `0` here would make every file
// in six real folders a candidate for deletion review.

#[test]
fn the_big_files_default_is_one_hundred_megabytes() {
    assert_eq!(
        Preferences::default().big_files_min_size_bytes,
        100 * 1024 * 1024
    );
    assert_eq!(DEFAULT_BIG_FILE_THRESHOLD_BYTES, 100 * 1024 * 1024);
}

#[test]
fn a_big_files_threshold_survives_a_round_trip() {
    let config = Config::new("big-files-round-trip");

    config.save(Preferences {
        big_files_min_size_bytes: 500 * 1024 * 1024,
        ..Preferences::default()
    });

    assert_eq!(config.load().big_files_min_size_bytes, 500 * 1024 * 1024);
}

#[test]
fn a_big_files_threshold_below_the_minimum_is_clamped_on_read() {
    let config = Config::new("big-files-too-small");

    // The value that motivated the clamp: every file everywhere becomes a candidate.
    config.write(r#"{"big_files_min_size_bytes": 0}"#);

    assert_eq!(
        config.load().big_files_min_size_bytes,
        MIN_BIG_FILE_THRESHOLD_BYTES
    );
}

#[test]
fn a_big_files_threshold_above_the_maximum_is_clamped_on_read() {
    let config = Config::new("big-files-too-large");

    config.write(r#"{"big_files_min_size_bytes": 999999999999999}"#);

    assert_eq!(
        config.load().big_files_min_size_bytes,
        MAX_BIG_FILE_THRESHOLD_BYTES
    );
}

#[test]
fn an_out_of_range_big_files_threshold_is_clamped_on_write_too() {
    let config = Config::new("big-files-clamp-on-write");

    config.save(Preferences {
        big_files_min_size_bytes: 1,
        ..Preferences::default()
    });

    // Not merely clamped when it comes back: the file on disk does not hold the bad value.
    assert!(
        config
            .read()
            .contains(&MIN_BIG_FILE_THRESHOLD_BYTES.to_string()),
        "the file kept a threshold that would flood the scan: {}",
        config.read()
    );
    assert_eq!(
        config.load().big_files_min_size_bytes,
        MIN_BIG_FILE_THRESHOLD_BYTES
    );
}

#[test]
fn every_threshold_the_chips_offer_round_trips_unchanged() {
    // 100 MB / 250 MB / 500 MB / 1 GB / 2 GB — the presets `SizeThresholdFilter.svelte` offers.
    let config = Config::new("big-files-offered");

    for bytes in [
        100 * 1024 * 1024,
        250 * 1024 * 1024,
        500 * 1024 * 1024,
        1024 * 1024 * 1024,
        2 * 1024 * 1024 * 1024,
    ] {
        config.save(Preferences {
            big_files_min_size_bytes: bytes,
            ..Preferences::default()
        });
        assert_eq!(
            config.load().big_files_min_size_bytes,
            bytes,
            "{bytes} bytes did not survive"
        );
    }
}

#[test]
fn all_three_clamps_do_not_interfere() {
    let sane = Preferences {
        ui_scale: 40.0,
        vitals_poll_ms: 2_000,
        big_files_min_size_bytes: 500 * 1024 * 1024,
        ..Preferences::default()
    }
    .sanitised();

    assert_eq!(sane.ui_scale, 1.5);
    assert_eq!(sane.vitals_poll_ms, 2_000);
    assert_eq!(sane.big_files_min_size_bytes, 500 * 1024 * 1024);
}

#[test]
fn the_big_files_bounds_are_fifty_megabytes_to_ten_gigabytes() {
    assert_eq!(MIN_BIG_FILE_THRESHOLD_BYTES, 50 * 1024 * 1024);
    assert_eq!(MAX_BIG_FILE_THRESHOLD_BYTES, 10 * 1024 * 1024 * 1024);
}
