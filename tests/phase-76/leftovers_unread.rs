//! Found on a real Bluefin: `flatpak` could not start, its empty answer was read as "no app is
//! installed", and the data of an installed app was offered for deletion as a leftover.

use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;

use cleanux_leftovers::{scan, LeftoverSource, Unread};

fn names(list: &[&str]) -> HashSet<String> {
    list.iter().map(ToString::to_string).collect()
}

/// A home folder of its own for each test, removed at the end of it.
struct Home(PathBuf);

impl Home {
    fn new(name: &str) -> Self {
        let home =
            std::env::temp_dir().join(format!("cleanux-unread-{name}-{}", std::process::id()));
        for folder in [
            "snap/firefox",
            "snap/gone",
            ".var/app/org.Kept",
            ".var/app/org.Gone",
        ] {
            fs::create_dir_all(home.join(folder)).unwrap();
        }
        Self(home)
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn a_source_that_does_not_answer_has_no_leftovers() {
    let home = Home::new("fails");
    let report = scan(&home.0, Ok(names(&["firefox"])), Err("no libssh".into()));

    assert!(report.flatpak.is_empty(), "{:?}", report.flatpak);
    assert_eq!(
        report.unread,
        [Unread {
            source: LeftoverSource::Flatpak,
            reason: "no libssh".into()
        }]
    );
    // The other one is unaffected.
    assert_eq!(report.snap.len(), 1);
    assert_eq!(report.snap[0].name, "gone");

    let neither = scan(&home.0, Err("a".into()), Err("b".into()));
    assert!(neither.snap.is_empty() && neither.flatpak.is_empty());
    assert_eq!(neither.unread.len(), 2);
}

#[test]
fn an_answer_with_no_apps_is_still_an_answer() {
    let home = Home::new("answers");
    let report = scan(&home.0, Ok(names(&[])), Ok(names(&["org.Kept"])));
    assert!(report.unread.is_empty());
    assert_eq!(report.snap.len(), 2);
    assert_eq!(report.flatpak.len(), 1);
    assert_eq!(report.flatpak[0].name, "org.Gone");
}
