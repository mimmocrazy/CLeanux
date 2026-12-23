//! Phase 41 — atomic, crash-safe preference writes.
//!
//! `prompt_bug_audit.md` found `write_to_disk` calling `std::fs::write` directly: a write that
//! is interrupted midway — the process killed, the machine losing power — leaves
//! `preferences.json` holding whatever bytes had landed so far, which the permissive read path
//! (`read_from_disk` falls back to defaults on anything that does not parse) would silently
//! swallow as "nothing was ever saved," discarding every preference the user had actually set.
//! `write_preferences_to` now writes the new content to a sibling temp file, flushes it, and
//! only then `rename`s it over the real name — atomic on the same filesystem, so no reader ever
//! observes a half-written file.
//!
//! Registered as a plain `[[test]]` binary in `src-tauri/Cargo.toml`, exactly like
//! `tests/phase-21d/preferences.rs`: everything here goes through `save_preferences`/
//! `load_preferences`, both already `pub` on `cleanux_lib::preferences`, so the atomic-write
//! internals need no wider visibility than they already have. The existing zoom/poll/threshold/
//! window-bounds clamping is already covered by `tests/phase-21d`, `tests/phase-22b` and
//! `tests/phase-39a` and is not repeated here.
//!
//! Every test points `XDG_CONFIG_HOME` at a temporary directory, guarded by the same
//! `env_lock()` idiom those phases use — the variable is process-wide, and this file's own
//! tests run as one shared binary.

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, OnceLock};

use cleanux_lib::preferences::{load_preferences, save_preferences, Preferences};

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
            "cleanux-phase41-preferences-{name}-{}-{:?}",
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

    fn save(&self, preferences: Preferences) -> Result<(), String> {
        tauri::async_runtime::block_on(save_preferences(preferences))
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

#[test]
fn a_save_leaves_valid_json_holding_the_last_snapshot() {
    let config = Config::new("valid-json");
    let prefs = Preferences {
        sort_column: "cpu".to_string(),
        ..Preferences::default()
    };
    config.save(prefs).expect("save");

    let text = std::fs::read_to_string(config.file()).expect("read");
    let parsed: Preferences = serde_json::from_str(&text).expect("valid json");
    assert_eq!(parsed.sort_column, "cpu");
}

#[test]
fn the_written_file_is_not_group_or_world_readable() {
    use std::os::unix::fs::PermissionsExt;

    let config = Config::new("permissions");
    config.save(Preferences::default()).expect("save");

    let mode = std::fs::metadata(config.file())
        .expect("metadata")
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600, "mode was {:o}", mode & 0o777);
}

#[test]
fn no_temp_file_is_left_behind_after_a_save() {
    let config = Config::new("no-leftover-tmp");
    config.save(Preferences::default()).expect("save");

    let entries: Vec<String> = std::fs::read_dir(config.file().parent().expect("parent"))
        .expect("read_dir")
        .filter_map(std::result::Result::ok)
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .collect();

    assert_eq!(
        entries,
        vec!["preferences.json".to_string()],
        "no preferences.json.tmp-* file must survive a completed save"
    );
}

#[test]
fn a_corrupt_file_loads_as_defaults_and_is_repaired_by_the_next_save() {
    let config = Config::new("corrupt-repair");
    std::fs::create_dir_all(config.file().parent().expect("parent")).expect("app dir");
    std::fs::write(config.file(), "{ not json").expect("write garbage");

    let loaded = config.load();
    assert_eq!(
        loaded,
        Preferences::default(),
        "a corrupt file must fall back to defaults rather than fail to start"
    );

    let prefs = Preferences {
        onboarding_completed: true,
        ..Preferences::default()
    };
    config.save(prefs).expect("save");

    let repaired = config.load();
    assert!(
        repaired.onboarding_completed,
        "the next save must overwrite the corrupt content, not merge with or preserve it"
    );
}

#[test]
fn a_symlinked_config_file_is_refused_by_name_rather_than_written_through() {
    let config = Config::new("symlink-refused");
    std::fs::create_dir_all(config.file().parent().expect("parent")).expect("app dir");

    let real_target = config.root.join("elsewhere.json");
    std::fs::write(&real_target, "not preferences").expect("write target");
    std::os::unix::fs::symlink(&real_target, config.file()).expect("symlink");

    let result = config.save(Preferences::default());

    assert!(result.is_err(), "a symlinked config path must be refused");
    assert!(
        result.unwrap_err().contains("symlink"),
        "the refusal must name the reason, not just fail silently"
    );
    assert_eq!(
        std::fs::read_to_string(&real_target).expect("target unchanged"),
        "not preferences",
        "a refused write must never reach the symlink's target"
    );
}
