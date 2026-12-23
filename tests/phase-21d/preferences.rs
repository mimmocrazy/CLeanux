//! Phase 21D — the stored interface zoom.
//!
//! `preferences.json` is plain JSON in the user's config directory. It is editable by hand, it
//! survives upgrades, and it is read before the first paint — so it is the one input to this app
//! that can arrive holding a value the app never wrote and cannot draw with.
//!
//! A stray `0.01` there renders the whole interface at a size too small to find the control that
//! would undo it, with no way back except editing the same file again. That is why the clamp is
//! applied **on read as well as on write**: clamping on write alone protects exactly the values
//! that were never in danger.
//!
//! Every test that touches the filesystem points `XDG_CONFIG_HOME` at a temporary directory, so
//! the real `~/.config/cleanux/preferences.json` is never read and never written. The variable
//! is process-wide, so those tests take a lock, exactly as `tests/phase-5/autostart_write.rs`
//! does.

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};

use cleanux_lib::preferences::{
    load_preferences, save_preferences, Preferences, MAX_UI_SCALE, MIN_UI_SCALE,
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
            "cleanux-phase21d-{name}-{}-{:?}",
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
fn the_default_is_whatever_the_desktop_already_decided() {
    // 1.0 is not "small" or "large": it is the app declining to have an opinion about the size of
    // text until the user expresses one. A desktop already scaled to 200% stays scaled to 200%.
    assert_eq!(Preferences::default().ui_scale, 1.0);
}

#[test]
fn a_scale_survives_a_round_trip() {
    let config = Config::new("round-trip");

    config.save(Preferences {
        ui_scale: 1.25,
        ..Preferences::default()
    });

    assert_eq!(config.load().ui_scale, 1.25);
}

#[test]
fn a_scale_the_user_typed_too_small_is_clamped_on_read() {
    let config = Config::new("too-small");

    // The value that motivated the clamp. At 0.01 the shortcut that would undo it is unreadable.
    config.write(r#"{"ui_scale": 0.01}"#);

    assert_eq!(config.load().ui_scale, MIN_UI_SCALE);
}

#[test]
fn a_scale_the_user_typed_too_large_is_clamped_on_read() {
    let config = Config::new("too-large");

    config.write(r#"{"ui_scale": 40.0}"#);

    assert_eq!(config.load().ui_scale, MAX_UI_SCALE);
}

#[test]
fn a_scale_that_is_not_a_number_becomes_one() {
    // `NaN.clamp(min, max)` is `NaN`, so clamping alone would let this through — and `setZoom(NaN)`
    // is not a size. Serde will not parse a bare `NaN`, so the way in is arithmetic on a value
    // this app never wrote; the guard is here because the cost of being wrong is an unusable window.
    let clamped = Preferences {
        ui_scale: f32::NAN,
        ..Preferences::default()
    }
    .sanitised();

    assert_eq!(clamped.ui_scale, 1.0);

    for value in [f32::INFINITY, f32::NEG_INFINITY] {
        let clamped = Preferences {
            ui_scale: value,
            ..Preferences::default()
        }
        .sanitised();
        assert_eq!(clamped.ui_scale, 1.0, "{value} was not replaced");
    }
}

#[test]
fn an_out_of_range_scale_is_clamped_on_write_too() {
    let config = Config::new("clamp-on-write");

    config.save(Preferences {
        ui_scale: 9.0,
        ..Preferences::default()
    });

    // Not merely clamped when it comes back: the file on disk does not hold the bad value, so a
    // future reader — including a human opening it in an editor — never sees one.
    assert!(
        config.read().contains("1.5"),
        "the file kept a value the app cannot draw with: {}",
        config.read()
    );
    assert_eq!(config.load().ui_scale, MAX_UI_SCALE);
}

#[test]
fn a_preferences_file_written_before_this_phase_still_loads() {
    let config = Config::new("older-file");

    // Exactly what Phase 14 wrote: no `ui_scale` key at all. `#[serde(default)]` on the struct is
    // what makes this work, and it is worth a test because losing every other setting on upgrade
    // is a far worse bug than the one this phase set out to fix.
    config.write(
        r#"{
            "refresh_seconds": 5,
            "sort_column": "cpu",
            "sort_descending": false,
            "show_system": true,
            "system_overrides": { "desktop:example": true },
            "onboarding_completed": true
        }"#,
    );

    let loaded = config.load();

    assert_eq!(loaded.ui_scale, 1.0);
    assert_eq!(loaded.refresh_seconds, 5);
    assert_eq!(loaded.sort_column, "cpu");
    assert!(loaded.show_system);
    assert_eq!(loaded.system_overrides.get("desktop:example"), Some(&true));
}

#[test]
fn a_corrupt_file_still_starts_the_app() {
    let config = Config::new("corrupt");

    config.write("{ this is not json");

    // Unchanged from before this phase, and re-asserted because `sanitised()` now runs on the
    // fallback too: a half-written file loses the preferences, never the launch.
    assert_eq!(config.load(), Preferences::default());
}

#[test]
fn the_bounds_are_the_ones_the_shortcuts_step_through() {
    // The steps live in `src/lib/stores/uiScale.svelte.ts`. If the two ever disagree, the end of
    // the range becomes unreachable from the keyboard or the stored value stops round-tripping —
    // so the ends are pinned here as well as there.
    assert_eq!(MIN_UI_SCALE, 0.8);
    assert_eq!(MAX_UI_SCALE, 1.5);
}
