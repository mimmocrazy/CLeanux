//! Remembering how the user left the tool.
//!
//! Sort order and refresh interval are the settings a person changes once and expects to
//! stay changed; re-choosing them at every launch is the kind of small friction that makes
//! a tool feel unfinished.
//!
//! Deliberately permissive on read: a corrupt or half-written file falls back to defaults
//! rather than refusing to start. Losing a sort preference is not worth an error dialog.

use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::Write as _;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::{LogicalSize, Runtime, WebviewWindow, Window};

use crate::blocking::{blocking_or, try_blocking};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Preferences {
    /// Seconds between automatic refreshes; `0` means manual only.
    pub refresh_seconds: u32,
    /// Column to sort by: `name`, `cpu`, `memory`, `started`.
    pub sort_column: String,
    pub sort_descending: bool,
    pub show_system: bool,
    /// Per-application correction to the built-in `is_system` heuristic, keyed by
    /// `AppGroup::key`. The heuristic is a curated best guess, not a promise: this is the
    /// user's way to move something it got wrong without waiting for a new release.
    /// `true` forces the app into the system list, `false` forces it into the main list.
    pub system_overrides: HashMap<String, bool>,
    /// Whether the user has seen and dismissed the first-run welcome tutorial.
    pub onboarding_completed: bool,
    /// Interface zoom, as the webview's own zoom factor. See [`sane_ui_scale`].
    pub ui_scale: f32,
    /// Milliseconds between Home dashboard vitals polls; `0` means paused.
    /// See [`sane_vitals_poll_ms`].
    pub vitals_poll_ms: u32,
    /// The size, in bytes, a file must reach before the "Large & Old Files" section reports it.
    /// See [`sane_big_files_min_size_bytes`].
    pub big_files_min_size_bytes: u64,
    /// The window's width in **logical** pixels, as the user last left it. See
    /// [`sane_window_size`].
    pub window_width: u32,
    /// The window's height in **logical** pixels. See [`sane_window_size`].
    pub window_height: u32,
    /// Whether the window was maximised on close. Stored separately from the size, and the
    /// size is *not* overwritten while it is true — see [`remember_window_geometry`].
    pub window_maximized: bool,
}

/// The zoom range the shortcuts step through. Anything outside it is not a preference the app
/// can have produced.
pub const MIN_UI_SCALE: f32 = 0.8;
pub const MAX_UI_SCALE: f32 = 1.5;

/// A zoom factor that will not make the window unusable.
///
/// **Applied on read as well as on write.** The preferences file is plain JSON in the user's
/// config directory and can be edited by hand, and a stray `0.01` there would render the whole
/// interface at a size too small to find the control that would undo it — with no way back
/// except editing the same file again. Clamping on write alone protects only the values this
/// app wrote, which are exactly the ones that were never in danger.
///
/// A non-finite value is not clamped but replaced: `NaN.clamp(..)` is `NaN`, and `setZoom(NaN)`
/// is not a size.
fn sane_ui_scale(value: f32) -> f32 {
    if !value.is_finite() {
        return 1.0;
    }
    value.clamp(MIN_UI_SCALE, MAX_UI_SCALE)
}

/// The polling range the Home header's control steps through. `0` is outside it on purpose: it
/// is not a slow interval, it is the absence of one.
pub const MIN_VITALS_POLL_MS: u32 = 1_000;
pub const MAX_VITALS_POLL_MS: u32 = 60_000;

/// The default: five seconds. Phase 14 polled every 1.5 s, which made every graph on the
/// dashboard flicker rather than inform — a trace that redraws faster than it can be read is
/// decoration. Five seconds is slow enough to watch and fast enough to notice.
pub const DEFAULT_VITALS_POLL_MS: u32 = 5_000;

/// A polling interval this app will actually run a timer at.
///
/// Applied on read as well as on write, for the same reason as [`sane_ui_scale`]: this file is
/// hand-editable, and a `1` there would put a `/proc` sweep and an IPC round trip on a 1 ms
/// timer for as long as the window is open. That is a busy loop with a config key.
///
/// `0` passes through untouched — it means *paused*, which is a state the dashboard has, not a
/// value out of range.
fn sane_vitals_poll_ms(value: u32) -> u32 {
    if value == 0 {
        return 0;
    }
    value.clamp(MIN_VITALS_POLL_MS, MAX_VITALS_POLL_MS)
}

/// The threshold range the "Large & Old Files" chips step through: 50 MB is the smallest preset
/// worth calling "large", 10 GB the largest a personal file plausibly reaches without being a VM
/// image or similar the user already knows about.
pub const MIN_BIG_FILE_THRESHOLD_BYTES: u64 = 50 * 1024 * 1024;
pub const MAX_BIG_FILE_THRESHOLD_BYTES: u64 = 10 * 1024 * 1024 * 1024;

/// The default: 100 MB. Big enough that an ordinary document or photo never appears, small
/// enough to catch the forgotten ISO or archive this section exists for.
pub const DEFAULT_BIG_FILE_THRESHOLD_BYTES: u64 = 100 * 1024 * 1024;

/// A size threshold the scan will actually find something useful at.
///
/// Applied on read as well as on write, for the same reason as [`sane_vitals_poll_ms`]: this file
/// is hand-editable, and a `0` here would make every file in six real folders — including ones
/// with nothing to do with cleanup — a candidate for deletion review.
fn sane_big_files_min_size_bytes(value: u64) -> u64 {
    value.clamp(MIN_BIG_FILE_THRESHOLD_BYTES, MAX_BIG_FILE_THRESHOLD_BYTES)
}

/// The floor `tauri.conf.json` already enforces through `minWidth`/`minHeight`. Repeated here
/// because a stored size the window manager would refuse is not a size worth restoring — and
/// because the two are the same promise made in two places, which is exactly the kind of pair
/// a test should pin.
pub const MIN_WINDOW_WIDTH: u32 = 800;
pub const MIN_WINDOW_HEIGHT: u32 = 560;

/// Not a display size — a sanity ceiling. Nothing physical is 20 000 logical pixels across, so
/// a larger number in the file is a typo or a corrupted write, not a window the user chose.
pub const MAX_WINDOW_DIMENSION: u32 = 20_000;

/// The size the app opens at when nothing has been stored yet, and the value
/// `tauri.conf.json` declares. Phase 39A raised it from 1000x700: at that width the Home
/// console had ~700 logical pixels for a three-column grid, which is where the pillars'
/// breakdown lines started being ellipsised before anything had collapsed.
pub const DEFAULT_WINDOW_WIDTH: u32 = 1440;
pub const DEFAULT_WINDOW_HEIGHT: u32 = 900;

/// A window size the app can actually open at.
///
/// Applied on read as well as on write, for the same reason as [`sane_ui_scale`]: the file is
/// hand-editable, and a `{"window_width": 1}` there would restore a window too small to hold
/// the control that would resize it back — with no way out except editing the same file again.
fn sane_window_size(width: u32, height: u32) -> (u32, u32) {
    (
        width.clamp(MIN_WINDOW_WIDTH, MAX_WINDOW_DIMENSION),
        height.clamp(MIN_WINDOW_HEIGHT, MAX_WINDOW_DIMENSION),
    )
}

/// The stored size, reduced to what the current screen can actually show.
///
/// A size is valid at the moment it is written and can stop being valid before it is read
/// again: an external monitor is unplugged, a laptop is docked into a smaller panel, the file
/// is copied to another machine. Restoring 2560x1440 onto a 1366x768 screen puts the window
/// controls — this app draws its own, `decorations: false` — past the edge of the display.
///
/// Both arguments are **logical** pixels. A zero-sized work area means the runtime could not
/// report one; the stored size is then trusted unchanged, since a clamp to zero would be
/// worse than the problem it guards against.
///
/// The result is never taken below [`MIN_WINDOW_WIDTH`]/[`MIN_WINDOW_HEIGHT`]: on a screen
/// smaller than the floor the window manager decides, and pretending otherwise here would only
/// write a size the window cannot hold.
#[must_use]
pub fn fit_to_work_area(width: u32, height: u32, area_width: u32, area_height: u32) -> (u32, u32) {
    if area_width == 0 || area_height == 0 {
        return (width, height);
    }

    (
        width.min(area_width).max(MIN_WINDOW_WIDTH),
        height.min(area_height).max(MIN_WINDOW_HEIGHT),
    )
}

impl Preferences {
    /// The same preferences with every field the app cannot act on replaced by one it can.
    pub fn sanitised(mut self) -> Self {
        self.ui_scale = sane_ui_scale(self.ui_scale);
        self.vitals_poll_ms = sane_vitals_poll_ms(self.vitals_poll_ms);
        self.big_files_min_size_bytes =
            sane_big_files_min_size_bytes(self.big_files_min_size_bytes);
        (self.window_width, self.window_height) =
            sane_window_size(self.window_width, self.window_height);
        self
    }
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            // Live by default since Phase 64: the picture on that screen is made of readings
            // over time. They are taken only while the screen is open, and the list keeps its
            // order under the pointer, so a redraw never moves the row being aimed at.
            refresh_seconds: 2,
            // What is eating memory is the reason to open this screen.
            sort_column: "memory".to_string(),
            sort_descending: true,
            show_system: false,
            system_overrides: HashMap::new(),
            onboarding_completed: false,
            // Whatever the desktop's own scaling already decided. The app does not get an
            // opinion about the size of text until the user expresses one.
            ui_scale: 1.0,
            vitals_poll_ms: DEFAULT_VITALS_POLL_MS,
            big_files_min_size_bytes: DEFAULT_BIG_FILE_THRESHOLD_BYTES,
            window_width: DEFAULT_WINDOW_WIDTH,
            window_height: DEFAULT_WINDOW_HEIGHT,
            // Not maximised: an app that takes the whole screen without being asked to has
            // made a decision about the user's desktop that is not its to make.
            window_maximized: false,
        }
    }
}

fn preferences_path() -> Option<PathBuf> {
    let base = std::env::var("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|_| std::env::var("HOME").map(|home| PathBuf::from(home).join(".config")))
        .ok()?;

    Some(base.join("cleanux").join("preferences.json"))
}

/// One process-wide lock over every preferences read-modify-write cycle.
///
/// [`save_preferences`] (the frontend's save-queue) and [`remember_window_geometry`] (Rust's own
/// `WindowEvent::CloseRequested` handler) each read the file, change only the fields they own,
/// and write the whole object back. Phase 41's atomic rename made that write itself torn-proof,
/// but not correct under overlap: if both cycles' *reads* happen before either one's *write*,
/// whichever writes second overwrites the other's change with a copy taken before it ever
/// happened — a valid, fully-formed JSON file, but the wrong one, and neither caller's `Err`
/// path (there isn't one) would ever reveal it. `preferences_lock` makes "read, merge, write" one
/// indivisible step for both, so a concurrent one always sees the other's write already landed,
/// never a copy taken before it.
///
/// A private `static` rather than Tauri-managed `State`: `remember_window_geometry` runs from a
/// raw `WindowEvent` callback, not through a `#[tauri::command]`, and `save_preferences`'s exact
/// signature is called directly by several `[[test]]` binaries
/// (`tests/phase-41/preferences_atomic.rs`, `tests/phase-39a/window_geometry.rs`) that construct
/// no Tauri app at all — both reach a module-private lock uniformly, where threading a
/// `tauri::State` through either call site would not.
fn preferences_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

/// The file, read and sanitised, or defaults if there is nothing readable there.
///
/// Blocking, and deliberately so for the two callers that are not commands: the window-geometry
/// handlers run on the event loop at startup and at close, where there is no `await` to hand
/// the work to and no window left to report a failure in. Both are one small local file.
fn read_from_disk() -> Preferences {
    let Some(path) = preferences_path() else {
        return Preferences::default();
    };
    read_from_disk_at(&path)
}

/// The body of [`read_from_disk`], with the source path as a parameter — same split as
/// [`write_preferences_to`], so the read half of a read-modify-write cycle can be exercised
/// against a temporary file instead of the user's real `preferences.json`.
fn read_from_disk_at(path: &Path) -> Preferences {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Preferences>(&text).ok())
        .unwrap_or_default()
        .sanitised()
}

/// The body of [`save_preferences`]'s write, with the destination path as a parameter — same
/// split as [`write_preferences_to`], so `tests/phase-41/preferences_concurrency.rs` can drive it
/// directly against a temporary file without a real IPC round trip.
///
/// Merges `incoming` onto whatever is already on disk rather than writing it as-is: the
/// frontend's own copy of `window_width`/`window_height`/`window_maximized` is whatever it held
/// at the last `load_preferences`, which [`remember_window_geometry`] can have moved past since
/// — an unrelated save (a sort-column change, say) must not roll a resize back to that stale
/// copy. The read, merge and write together are one critical section under `preferences_lock`,
/// so this can never interleave with a concurrent `remember_window_geometry` and lose either
/// side's update to the other.
fn store_frontend_preferences(path: &Path, incoming: Preferences) -> Result<(), String> {
    let _guard = preferences_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let current = read_from_disk_at(path);
    let merged = Preferences {
        window_width: current.window_width,
        window_height: current.window_height,
        window_maximized: current.window_maximized,
        ..incoming
    };
    write_preferences_to(path, merged)
}

/// The body of [`remember_window_geometry`], with the values already read out of the window and
/// the destination path as parameters — so `tests/phase-41/preferences_concurrency.rs` can
/// exercise the read-modify-write race without a real window, the same way
/// [`store_frontend_preferences`] is tested without a real IPC call.
///
/// Reads the file first and changes only the three window fields: everything else in it — sort
/// order, zoom, the system-list overrides — belongs to the frontend, which has been writing the
/// same file all session. Under the same `preferences_lock` as [`store_frontend_preferences`],
/// for the same reason.
///
/// `pub`, like [`fit_to_work_area`], purely so `tests/phase-39a/window_geometry.rs` — an external
/// `[[test]]` binary — can call it directly: this is now the only write path that actually
/// persists window geometry (`save_preferences` merges the on-disk geometry back in rather than
/// trusting a caller's own copy, which is the fix this function exists for), so that suite's
/// write-side clamp tests go through it instead of `save_preferences`.
pub fn store_window_geometry(
    path: &Path,
    maximized: bool,
    size: Option<(u32, u32)>,
) -> Result<(), String> {
    let _guard = preferences_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut current = read_from_disk_at(path);
    current.window_maximized = maximized;
    // A maximised window's own size is the screen's — see remember_window_geometry.
    if let Some((width, height)) = size {
        current.window_width = width;
        current.window_height = height;
    }
    write_preferences_to(path, current)
}

/// Writes `preferences` to `path`, sanitising first so a value the app will not act on never
/// reaches disk — not even for a future reader opening it in an editor. Called, under
/// `preferences_lock`, by both [`store_frontend_preferences`] and [`store_window_geometry`]; a
/// plain function taking the path as a parameter so `tests/phase-41/preferences_atomic.rs` can
/// also exercise it directly against a temporary file instead of the user's real
/// `preferences.json`.
///
/// Crash-safe by construction: the new content lands in a sibling temporary file first, is
/// flushed to disk, and only then takes the real name via `rename` — which POSIX guarantees is
/// atomic on the same filesystem, so nothing that opens `preferences.json` mid-write, including
/// this app on its next launch, can ever observe a half-written file. The parent directory is
/// synced too, because the rename is only durable once the directory entry pointing at the new
/// name has itself reached disk — without that, a crash right after `rename` could still
/// resurrect the old file.
fn write_preferences_to(path: &Path, preferences: Preferences) -> Result<(), String> {
    let preferences = preferences.sanitised();

    let parent = path
        .parent()
        .ok_or_else(|| format!("{} has no parent directory", path.display()))?;
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("could not create {}: {e}", parent.display()))?;

    // A symlinked preferences.json would have this app write through it to wherever it points —
    // potentially somewhere it has no business touching. Refused outright rather than followed:
    // `symlink_metadata` inspects the link itself, never where it leads, and a path that does
    // not exist yet (the common case, on first run) is not a symlink and passes through.
    if std::fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err(format!(
            "{} is a symlink; refusing to write through it",
            path.display()
        ));
    }

    let text =
        serde_json::to_string_pretty(&preferences).map_err(|e| format!("could not encode: {e}"))?;

    let tmp_path = parent.join(format!(
        "preferences.json.tmp-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));

    if let Err(e) = write_and_sync(&tmp_path, text.as_bytes()) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("could not write {}: {e}", tmp_path.display()));
    }

    if let Err(e) = std::fs::rename(&tmp_path, path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("could not replace {}: {e}", path.display()));
    }

    // Best-effort: the file already has its new name by this point, so a failure here only
    // means the rename is less durable against a crash happening right now, not that anything
    // written above was lost.
    if let Ok(dir) = std::fs::File::open(parent) {
        let _ = dir.sync_all();
    }

    Ok(())
}

/// Writes `contents` to a brand-new file at `path`, mode `0600`, and flushes it to disk before
/// returning. `create_new` refuses to open a file that already exists there: the name already
/// carries this process's pid and a nanosecond timestamp, so a collision would mean something is
/// very wrong, not a race worth retrying past.
fn write_and_sync(path: &Path, contents: &[u8]) -> std::io::Result<()> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(contents)?;
    file.sync_all()
}

/// Async because it reads a file. Small and local, but `$XDG_CONFIG_HOME` can be redirected onto
/// a network mount, and the app's first paint waits on this call.
#[tauri::command]
pub async fn load_preferences() -> Preferences {
    blocking_or(Preferences::default(), read_from_disk).await
}

/// Async because it writes a file — see [`load_preferences`] for why that is not a formality.
///
/// Delegates to [`store_frontend_preferences`], which merges `preferences` onto whatever is on
/// disk rather than writing it verbatim — see that function's doc comment for why: it is what
/// keeps this call from racing [`remember_window_geometry`] and silently losing one side's
/// update to the other.
#[tauri::command]
pub async fn save_preferences(preferences: Preferences) -> Result<(), String> {
    try_blocking(move || {
        let path = preferences_path().ok_or("could not determine the configuration directory")?;
        store_frontend_preferences(&path, preferences)
    })
    .await
}

// --- Window geometry --------------------------------------------------------------------
//
// The one preference the user changes without ever opening a control: they drag the window to
// the size they want it and expect to find it there tomorrow. Handled entirely in Rust rather
// than through the frontend's `save_preferences` round trip, because the moment it has to be
// written — the window is closing — is the moment the webview is least able to be asked.
//
// The position is deliberately *not* stored. Size and maximised state give the user what they
// asked for; a stored point can put the window on a monitor that is no longer there, and this
// app draws its own title bar, so a window off the top edge has no controls left to grab.

/// Applies the stored geometry to the window, before it is shown.
///
/// A failure anywhere here leaves the window at the size `tauri.conf.json` declares, which is
/// the same size a first run gets. Losing a remembered size is not worth refusing to start.
pub fn restore_window_geometry<R: Runtime>(window: &WebviewWindow<R>) {
    let preferences = read_from_disk();

    // Clamped against the screen this window actually opened on, not the one it was last
    // closed on. See `fit_to_work_area`.
    let (width, height) = match window.current_monitor() {
        Ok(Some(monitor)) => {
            let area = monitor
                .work_area()
                .size
                .to_logical::<u32>(monitor.scale_factor());
            fit_to_work_area(
                preferences.window_width,
                preferences.window_height,
                area.width,
                area.height,
            )
        }
        _ => (preferences.window_width, preferences.window_height),
    };

    let _ = window.set_size(LogicalSize::new(f64::from(width), f64::from(height)));

    if preferences.window_maximized {
        let _ = window.maximize();
    }
}

/// Stores the geometry the user is leaving behind, on close.
///
/// Reads the values out of the window, then delegates to [`store_window_geometry`] — see that
/// function's doc comment for why it reads the file first and touches only the three window
/// fields, and why that whole cycle runs under `preferences_lock`: it is what keeps this call
/// from racing [`save_preferences`] and silently losing one side's update to the other.
pub fn remember_window_geometry<R: Runtime>(window: &Window<R>) {
    let Ok(maximized) = window.is_maximized() else {
        return;
    };

    // A maximised window's own size is the screen's. Storing it would mean that un-maximising
    // after the next launch drops the user at full-screen dimensions rather than back at the
    // size they had chosen — so while maximised, the stored size is left exactly as it was.
    let size = if maximized {
        None
    } else {
        let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
            return;
        };
        let logical = size.to_logical::<u32>(scale);
        Some((logical.width, logical.height))
    };

    let Some(path) = preferences_path() else {
        return;
    };
    let _ = store_window_geometry(&path, maximized, size);
}

#[cfg(test)]
#[path = "../../tests/phase-41/preferences_concurrency.rs"]
mod preferences_concurrency;
