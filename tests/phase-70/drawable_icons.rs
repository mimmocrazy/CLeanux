//! Phase 70: only pictures the webview can draw are handed to it. XPM is in the icon theme
//! specification and WebKit cannot read it: such an application showed a broken image.

use cleanux_procs::icons::{resolve, to_data_uri, IconSearchPath};
use std::fs;

#[test]
fn an_xpm_never_wins_and_never_travels() {
    let dir = std::env::temp_dir().join(format!("cleanux-phase70-icons-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let old = dir.join("editor.xpm");
    fs::write(&old, "/* XPM */").unwrap();
    let search = IconSearchPath {
        theme: None,
        theme_roots: Vec::new(),
        flat_dirs: vec![dir.clone()],
    };

    assert_eq!(resolve("editor", &search), None);
    assert_eq!(to_data_uri(&old), None, "named by its full path");

    let png = dir.join("editor.png");
    fs::write(&png, b"\x89PNG").unwrap();
    assert_eq!(resolve("editor", &search), Some(png));
    fs::remove_dir_all(&dir).unwrap();
}
