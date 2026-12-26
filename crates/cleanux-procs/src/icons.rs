//! Turning a `.desktop` icon name into an actual image.
//!
//! `Icon=claude-desktop` is not a path. Resolving it means walking the icon theme
//! directories in the order the XDG icon theme specification lays out, and snaps sidestep
//! the whole thing by writing absolute paths like
//! `/snap/code/current/meta/gui/vscode.png`.
//!
//! Resolution failing is ordinary, not an error: plenty of processes have no desktop entry
//! at all. The UI draws a coloured initial in that case, which reads better than a broken
//! image placeholder.

use std::path::{Path, PathBuf};

/// Where to look for icons, in order of preference.
#[derive(Debug, Clone)]
pub struct IconSearchPath {
    /// The user's current icon theme, e.g. `Yaru-red`. Tried before `hicolor`.
    pub theme: Option<String>,
    /// Theme roots, typically `~/.local/share/icons`, `/usr/share/icons`.
    pub theme_roots: Vec<PathBuf>,
    /// Flat directories holding loose icons, typically `/usr/share/pixmaps`.
    pub flat_dirs: Vec<PathBuf>,
}

impl IconSearchPath {
    /// The standard locations for a Linux desktop.
    #[must_use]
    pub fn system(home: &Path, theme: Option<String>) -> Self {
        Self {
            theme,
            theme_roots: vec![
                home.join(".local/share/icons"),
                home.join(".icons"),
                PathBuf::from("/usr/share/icons"),
                PathBuf::from("/usr/local/share/icons"),
            ],
            flat_dirs: vec![
                PathBuf::from("/usr/share/pixmaps"),
                home.join(".local/share/pixmaps"),
            ],
        }
    }
}

/// Icon sizes worth loading, largest first.
///
/// Capped at 128: the list draws icons at around 20 px, so a 512 px source is only a bigger
/// file to read and inline on every refresh.
const PREFERRED_SIZES: &[&str] = &[
    "128x128", "64x64", "48x48", "32x32", "scalable", "24x24", "16x16",
];

/// The formats the webview can draw. The icon theme specification also allows XPM; WebKit does not
/// read it, and shows a broken picture where the application's initial would have done better.
const EXTENSIONS: &[&str] = &["png", "svg"];

/// Finds the file backing an icon name, or `None` when nothing matches.
#[must_use]
pub fn resolve(name: &str, search: &IconSearchPath) -> Option<PathBuf> {
    if name.is_empty() {
        return None;
    }

    // Snaps and some third-party entries put an absolute path in Icon=.
    let as_path = Path::new(name);
    if as_path.is_absolute() {
        return as_path.exists().then(|| as_path.to_path_buf());
    }

    // The user's theme first, then hicolor, which every theme is required to fall back to.
    let mut themes: Vec<&str> = Vec::new();
    if let Some(theme) = &search.theme {
        themes.push(theme);
    }
    themes.push("hicolor");

    for theme in themes {
        for root in &search.theme_roots {
            for size in PREFERRED_SIZES {
                // `48x48@2x` holds a higher-density variant of the same nominal size.
                for dir in [
                    root.join(theme).join(size).join("apps"),
                    root.join(theme).join(format!("{size}@2x")).join("apps"),
                ] {
                    if let Some(found) = first_match(&dir, name) {
                        return Some(found);
                    }
                }
            }
        }
    }

    for dir in &search.flat_dirs {
        if let Some(found) = first_match(dir, name) {
            return Some(found);
        }
    }

    None
}

fn first_match(dir: &Path, name: &str) -> Option<PathBuf> {
    for extension in EXTENSIONS {
        let candidate = dir.join(format!("{name}.{extension}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// Largest icon file we are willing to inline, in bytes.
///
/// Icons travel to the webview as data URIs inside the process list. A pathological
/// multi-megabyte icon would bloat every refresh, so it is skipped in favour of the
/// initial-letter fallback.
pub const MAX_ICON_BYTES: u64 = 512 * 1024;

/// Reads an icon file and encodes it as a `data:` URI the webview can render directly.
///
/// A data URI avoids exposing a filesystem path to the frontend and needs no extra
/// permissions: the app's CSP already allows `data:` images.
#[must_use]
pub fn to_data_uri(path: &Path) -> Option<String> {
    let metadata = std::fs::metadata(path).ok()?;
    if metadata.len() > MAX_ICON_BYTES {
        return None;
    }

    let bytes = std::fs::read(path).ok()?;
    let mime = match path.extension()?.to_str()? {
        "png" => "image/png",
        "svg" => "image/svg+xml",
        _ => return None,
    };

    Some(format!("data:{mime};base64,{}", base64(&bytes)))
}

/// Minimal base64 encoder.
///
/// Written out rather than pulling in a crate: this is the only place the project needs
/// base64, and a dependency is a supply-chain surface for twenty lines of arithmetic.
fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);

    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let triple = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);

        out.push(ALPHABET[(triple >> 18 & 0x3F) as usize] as char);
        out.push(ALPHABET[(triple >> 12 & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            ALPHABET[(triple >> 6 & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            ALPHABET[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
    }

    out
}
