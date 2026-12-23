//! Phase 39A — the window size the user left behind.
//!
//! `refresh_seconds`, `ui_scale` and the rest are preferences a person sets through a control.
//! The window's size is the one they set by dragging an edge, and until this phase the app
//! forgot it at every launch and reopened at 1000x700 — narrow enough that Home's console had
//! roughly 700 logical pixels for a three-column grid.
//!
//! Two clamps guard it, and they guard different things:
//!
//! * `sane_window_size`, applied inside `Preferences::sanitised()` on read **and** on write, is
//!   about the *file*: it is plain JSON in the user's config directory, and a `1` there would
//!   restore a window too small to contain the control that would resize it back.
//! * `fit_to_work_area`, applied at startup against the monitor the window actually opened on,
//!   is about the *screen*: a size that was valid when it was written stops being valid when an
//!   external display is unplugged, and this app draws its own title bar — a window past the top
//!   edge has no controls left to grab.
//!
//! Every test that touches the filesystem points `XDG_CONFIG_HOME` at a temporary directory, so
//! the real `~/.config/cleanux/preferences.json` is never read and never written. The variable is
//! process-wide, so those tests take a lock, exactly as `tests/phase-21d/preferences.rs` and
//! `tests/phase-22b/preferences.rs` do.
//!
//! **Post-Phase-41 update:** the write-side clamp tests below (`a_size_survives_a_round_trip`,
//! `maximised_survives_a_round_trip`, `an_out_of_range_size_is_clamped_on_write_too`) used to
//! drive `sane_window_size`'s write path through `save_preferences`, back when that command was
//! the only thing that ever wrote geometry to disk. A later fix made `save_preferences` merge the
//! on-disk `window_width`/`window_height`/`window_maximized` back into whatever it is given,
//! instead of trusting a caller's own copy of them — closing a lost-update race against
//! `remember_window_geometry`'s independent read-modify-write of the same file (see
//! `preferences.rs`'s `preferences_lock` doc comment). `store_window_geometry` — the function
//! `remember_window_geometry` itself delegates to — is now the only path that actually persists
//! geometry, so these three call it directly instead. Every assertion, and the scenario each test
//! covers, is unchanged; only the call that gets the value onto disk is.

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};

use cleanux_lib::preferences::{
    fit_to_work_area, load_preferences, store_window_geometry, Preferences,
    DEFAULT_BIG_FILE_THRESHOLD_BYTES, DEFAULT_VITALS_POLL_MS, DEFAULT_WINDOW_HEIGHT,
    DEFAULT_WINDOW_WIDTH, MAX_WINDOW_DIMENSION, MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH,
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
            "cleanux-phase39a-{name}-{}-{:?}",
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
}

impl Drop for Config {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
        std::env::remove_var("XDG_CONFIG_HOME");
    }
}

// --- The default -------------------------------------------------------------------------

#[test]
fn the_default_is_the_size_tauri_conf_declares() {
    // These two numbers exist in two places: here, and `app.windows[0]` in
    // `src-tauri/tauri.conf.json`. If they ever disagree, the first launch opens at one size and
    // then jumps to another the moment `restore_window_geometry` runs — the resize flash this
    // phase exists to remove, reintroduced by a stale constant.
    assert_eq!(Preferences::default().window_width, 1440);
    assert_eq!(Preferences::default().window_height, 900);
    assert_eq!(DEFAULT_WINDOW_WIDTH, 1440);
    assert_eq!(DEFAULT_WINDOW_HEIGHT, 900);

    let config = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json"),
    )
    .expect("tauri.conf.json");
    let config: serde_json::Value = serde_json::from_str(&config).expect("valid JSON");
    let window = &config["app"]["windows"][0];

    assert_eq!(
        window["width"].as_u64(),
        Some(u64::from(DEFAULT_WINDOW_WIDTH))
    );
    assert_eq!(
        window["height"].as_u64(),
        Some(u64::from(DEFAULT_WINDOW_HEIGHT))
    );
}

#[test]
fn the_floor_is_the_one_tauri_conf_enforces() {
    // `minWidth`/`minHeight` are what the window manager will actually honour. Clamping the
    // stored size to anything below them would write a size the window cannot be.
    let config = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json"),
    )
    .expect("tauri.conf.json");
    let config: serde_json::Value = serde_json::from_str(&config).expect("valid JSON");
    let window = &config["app"]["windows"][0];

    assert_eq!(
        window["minWidth"].as_u64(),
        Some(u64::from(MIN_WINDOW_WIDTH))
    );
    assert_eq!(
        window["minHeight"].as_u64(),
        Some(u64::from(MIN_WINDOW_HEIGHT))
    );

    // Phase 39A deliberately left the floor where it was. Container queries make the layout
    // correct below 1000px, so the floor no longer exists to protect the layout — but lowering
    // it is a separate decision, not a side effect of this one.
    assert_eq!(MIN_WINDOW_WIDTH, 800);
    assert_eq!(MIN_WINDOW_HEIGHT, 560);
}

#[test]
fn the_app_does_not_maximise_itself_by_default() {
    assert!(!Preferences::default().window_maximized);
}

// --- sane_window_size, through `sanitised()` -----------------------------------------------

#[test]
fn a_size_survives_a_round_trip() {
    let config = Config::new("round-trip");

    store_window_geometry(&config.file(), false, Some((1600, 1000))).expect("store geometry");

    let loaded = config.load();
    assert_eq!(loaded.window_width, 1600);
    assert_eq!(loaded.window_height, 1000);
}

#[test]
fn maximised_survives_a_round_trip() {
    let config = Config::new("maximised");

    store_window_geometry(&config.file(), true, None).expect("store geometry");

    assert!(config.load().window_maximized);
}

#[test]
fn a_size_below_the_floor_is_clamped_on_read() {
    let config = Config::new("too-small");

    // The value that motivated the clamp: a window with no room for the control that would
    // resize it back, and no way out except editing this same file again.
    config.write(r#"{"window_width": 1, "window_height": 1}"#);

    let loaded = config.load();
    assert_eq!(loaded.window_width, MIN_WINDOW_WIDTH);
    assert_eq!(loaded.window_height, MIN_WINDOW_HEIGHT);
}

#[test]
fn a_zero_size_is_clamped_rather_than_taken_literally() {
    let config = Config::new("zero");

    // What a truncated or half-written file looks like. `0` is not "no preference" here — the
    // absence of the key is, and `#[serde(default)]` already handles that.
    config.write(r#"{"window_width": 0, "window_height": 0}"#);

    let loaded = config.load();
    assert_eq!(loaded.window_width, MIN_WINDOW_WIDTH);
    assert_eq!(loaded.window_height, MIN_WINDOW_HEIGHT);
}

#[test]
fn an_absurd_size_is_clamped_on_read() {
    let config = Config::new("too-large");

    config.write(r#"{"window_width": 4000000, "window_height": 4000000}"#);

    let loaded = config.load();
    assert_eq!(loaded.window_width, MAX_WINDOW_DIMENSION);
    assert_eq!(loaded.window_height, MAX_WINDOW_DIMENSION);
}

#[test]
fn an_out_of_range_size_is_clamped_on_write_too() {
    let config = Config::new("clamp-on-write");

    store_window_geometry(&config.file(), false, Some((10, 10))).expect("store geometry");

    // Not merely clamped when it comes back: the file on disk does not hold the bad value, so a
    // future reader — including a human opening it in an editor — never sees one.
    let text = config.read();
    assert!(
        text.contains(&MIN_WINDOW_WIDTH.to_string()),
        "the file kept a width the window cannot be: {text}"
    );
    assert!(
        !text.contains(r#""window_width": 10"#),
        "the file kept a width the window cannot be: {text}"
    );
}

#[test]
fn every_clamp_leaves_the_others_alone() {
    // `sanitised()` now touches five fields. A test for each in isolation would not catch one of
    // them overwriting another's value on the way through.
    let sane = Preferences {
        ui_scale: 40.0,
        vitals_poll_ms: 2_000,
        big_files_min_size_bytes: 500 * 1024 * 1024,
        window_width: 1600,
        window_height: 1000,
        window_maximized: true,
        ..Preferences::default()
    }
    .sanitised();

    assert_eq!(sane.ui_scale, 1.5);
    assert_eq!(sane.vitals_poll_ms, 2_000);
    assert_eq!(sane.big_files_min_size_bytes, 500 * 1024 * 1024);
    assert_eq!(sane.window_width, 1600);
    assert_eq!(sane.window_height, 1000);
    assert!(sane.window_maximized);
}

// --- Backwards compatibility -----------------------------------------------------------------

#[test]
fn a_preferences_file_written_before_this_phase_still_loads() {
    let config = Config::new("older-file");

    // Exactly what Phase 25C wrote: every field this app had before 39A, and none of the three
    // it added. `#[serde(default)]` on the struct is what makes this work, and losing a sort
    // order or a zoom level on upgrade would be a far worse bug than the one this phase fixes.
    config.write(
        r#"{
            "refresh_seconds": 5,
            "sort_column": "cpu",
            "sort_descending": false,
            "show_system": true,
            "system_overrides": { "desktop:example": true },
            "onboarding_completed": true,
            "ui_scale": 1.25,
            "vitals_poll_ms": 2000,
            "big_files_min_size_bytes": 524288000
        }"#,
    );

    let loaded = config.load();

    assert_eq!(loaded.window_width, DEFAULT_WINDOW_WIDTH);
    assert_eq!(loaded.window_height, DEFAULT_WINDOW_HEIGHT);
    assert!(!loaded.window_maximized);

    // And nothing that file did carry was lost on the way through.
    assert_eq!(loaded.refresh_seconds, 5);
    assert_eq!(loaded.sort_column, "cpu");
    assert!(loaded.show_system);
    assert_eq!(loaded.ui_scale, 1.25);
    assert_eq!(loaded.vitals_poll_ms, 2_000);
    assert_eq!(loaded.big_files_min_size_bytes, 500 * 1024 * 1024);
}

#[test]
fn a_file_with_only_a_window_size_keeps_every_other_default() {
    let config = Config::new("only-window");

    config.write(r#"{"window_width": 1200, "window_height": 800}"#);

    let loaded = config.load();

    assert_eq!(loaded.window_width, 1200);
    assert_eq!(loaded.window_height, 800);
    assert_eq!(loaded.vitals_poll_ms, DEFAULT_VITALS_POLL_MS);
    assert_eq!(
        loaded.big_files_min_size_bytes,
        DEFAULT_BIG_FILE_THRESHOLD_BYTES
    );
    assert_eq!(loaded.ui_scale, 1.0);
}

// --- fit_to_work_area ------------------------------------------------------------------------

#[test]
fn a_size_that_fits_the_screen_is_returned_unchanged() {
    assert_eq!(fit_to_work_area(1440, 900, 2560, 1440), (1440, 900));
}

#[test]
fn a_size_wider_than_the_screen_is_brought_back_onto_it() {
    // The docking case: closed on a 2560-wide external monitor, reopened on a 1366-wide laptop
    // panel. Without this the window's own title bar — this app draws it, `decorations: false`
    // — starts past the right edge of the display.
    assert_eq!(fit_to_work_area(2560, 1400, 1366, 768), (1366, 768));
}

#[test]
fn only_the_dimension_that_overflows_is_reduced() {
    // A tall stored window on a short wide screen keeps its width. Scaling both to preserve an
    // aspect ratio would be inventing a preference the user never expressed.
    assert_eq!(fit_to_work_area(1200, 1400, 1920, 1000), (1200, 1000));
}

#[test]
fn the_work_area_is_not_the_whole_monitor() {
    // The caller passes `monitor.work_area()`, not `monitor.size()`: a full-height dock or a
    // top panel is space the window cannot use, and a window sized to the raw resolution ends
    // up with part of itself behind the panel.
    assert_eq!(fit_to_work_area(1920, 1080, 1920, 1053), (1920, 1053));
}

#[test]
fn a_screen_smaller_than_the_floor_does_not_produce_a_smaller_window() {
    // Below `minWidth`/`minHeight` the window manager decides what happens. Returning 640 here
    // would only write a size the window is not allowed to take.
    assert_eq!(
        fit_to_work_area(1440, 900, 640, 480),
        (MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
    );
}

#[test]
fn an_unreported_work_area_leaves_the_stored_size_alone() {
    // `current_monitor()` can return a monitor whose work area the runtime could not determine.
    // Clamping to zero would be far worse than the off-screen window this guards against.
    assert_eq!(fit_to_work_area(1440, 900, 0, 0), (1440, 900));
    assert_eq!(fit_to_work_area(1440, 900, 1920, 0), (1440, 900));
    assert_eq!(fit_to_work_area(1440, 900, 0, 1080), (1440, 900));
}

#[test]
fn the_default_size_fits_a_common_laptop_screen() {
    // 1440x900 is the new default, and the point of raising it was to open wide enough that
    // Home's grids do not collapse. On the most common small panel still in use (1366x768) it
    // is clamped down rather than opening off-screen — which is the behaviour, not a failure.
    let (width, height) = fit_to_work_area(DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT, 1366, 768);
    assert_eq!((width, height), (1366, 768));

    // ...and on anything 1440p or larger it opens at exactly the size that was chosen.
    assert_eq!(
        fit_to_work_area(DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT, 2560, 1440),
        (DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
    );
}
