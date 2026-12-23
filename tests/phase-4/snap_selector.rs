//! Phase 4 — the `name:revision` selector validator.
//!
//! This is the last check before a string becomes an argument to `snap remove` running as
//! root. It is what makes flag and command injection impossible **by construction** rather
//! than by escaping: nothing that passes here contains a space, a slash, a NUL or a `..`,
//! and nothing that passes here can begin with `-`.

use cleanux_protocol::{
    parse_request, validate_snap_selector, Action, Request, MAX_SNAP_NAME_LEN, MAX_SNAP_REVISIONS,
};

#[test]
fn accepts_the_selectors_a_real_machine_produces() {
    for good in [
        "brave:658",
        "code:252",
        "teams-for-linux:2015",
        "core22:2411",
        "gnome-46-2404:164",
        "snapd:27406",
        "0ad:1",
    ] {
        assert!(
            validate_snap_selector(good).is_ok(),
            "{good} is a real selector and must be accepted: {:?}",
            validate_snap_selector(good)
        );
    }
}

#[test]
fn accepts_a_sideloaded_revision() {
    // snapd numbers locally installed snaps `x1`, `x2`… Rejecting them would leave exactly
    // the revisions nothing else cleans up permanently unremovable, with no explanation the
    // user could act on.
    assert!(validate_snap_selector("mytest:x1").is_ok());
    assert!(validate_snap_selector("mytest:x42").is_ok());
}

#[test]
fn a_bare_name_without_a_revision_is_refused() {
    // This is the one that matters most in this file. `snap remove firefox` with no
    // `--revision` removes the snap *and the user's data*. A selector that could reach the
    // helper without a revision would turn a cleanup into a data loss.
    let error = validate_snap_selector("firefox").expect_err("a bare name must be refused");
    assert!(
        error.contains("revision"),
        "the refusal must say why: {error}"
    );
}

#[test]
fn refuses_anything_that_could_be_read_as_a_flag() {
    for bad in ["-rf:1", "--force:1", "-:1", "--:1"] {
        assert!(
            validate_snap_selector(bad).is_err(),
            "CRITICAL: {bad} could reach snap as an option"
        );
    }
}

#[test]
fn refuses_shell_metacharacters_and_separators() {
    // The helper never invokes a shell, so none of these could reach one. They are refused
    // anyway: defence that does not depend on a property of code somewhere else.
    for bad in [
        "; rm -rf /:1",
        "$(whoami):1",
        "`reboot`:1",
        "a&b:1",
        "a|b:1",
        "a b:1",
        "a\tb:1",
        "a\nb:1",
        "a\u{0}b:1",
    ] {
        assert!(
            validate_snap_selector(bad).is_err(),
            "{bad:?} must be refused"
        );
    }
}

#[test]
fn refuses_paths_and_traversal() {
    for bad in [
        "../../etc/passwd:1",
        "/usr/bin/snap:1",
        "./x:1",
        "a/b:1",
        "..:1",
    ] {
        assert!(
            validate_snap_selector(bad).is_err(),
            "{bad:?} must be refused"
        );
    }
}

#[test]
fn refuses_a_revision_that_is_not_a_number() {
    for bad in [
        "brave:",
        "brave:abc",
        "brave:6 58",
        "brave:-1",
        "brave:1;2",
        "brave:../1",
        "brave:x",
        "brave:xx1",
        "brave:1x",
        "brave:99999999999999999999",
    ] {
        assert!(
            validate_snap_selector(bad).is_err(),
            "{bad:?} must be refused as a revision"
        );
    }
}

#[test]
fn enforces_snapd_own_name_rules() {
    assert!(validate_snap_selector(":1").is_err(), "empty name");
    assert!(validate_snap_selector("Brave:1").is_err(), "uppercase");
    assert!(validate_snap_selector("my_app:1").is_err(), "underscore");
    assert!(validate_snap_selector("my.app:1").is_err(), "dot");
    assert!(
        validate_snap_selector("myapp-:1").is_err(),
        "trailing hyphen"
    );
    assert!(
        validate_snap_selector("-myapp:1").is_err(),
        "leading hyphen"
    );

    let too_long = format!("{}:1", "a".repeat(MAX_SNAP_NAME_LEN + 1));
    assert!(validate_snap_selector(&too_long).is_err());

    let at_limit = format!("{}:1", "a".repeat(MAX_SNAP_NAME_LEN));
    assert!(validate_snap_selector(&at_limit).is_ok());
}

#[test]
fn unicode_lookalikes_are_refused() {
    for bad in [
        "brаve:1", // Cyrillic 'а'
        "brave\u{200b}:1",
        "𝗯rave:1",
        "brave:１", // full-width digit
    ] {
        assert!(
            validate_snap_selector(bad).is_err(),
            "{bad:?} must be refused"
        );
    }
}

#[test]
fn an_empty_request_is_refused() {
    let action = Action::RemoveSnapRevisions {
        revisions: Vec::new(),
    };
    assert!(
        action.validate().is_err(),
        "nothing selected is not a cleanup"
    );
}

#[test]
fn an_oversized_request_is_refused() {
    let action = Action::RemoveSnapRevisions {
        revisions: (0..=MAX_SNAP_REVISIONS)
            .map(|n| format!("app{n}:1"))
            .collect(),
    };
    let error = action.validate().expect_err("must be refused");
    assert!(error.contains("too many"), "{error}");
}

#[test]
fn one_bad_selector_refuses_the_whole_request() {
    let action = Action::RemoveSnapRevisions {
        revisions: vec!["brave:658".to_string(), "-rf:1".to_string()],
    };
    assert!(action.validate().is_err());
}

#[test]
fn the_flatpak_action_validates_with_nothing_to_check() {
    // It carries no fields on purpose: no caller data means nothing to inject. Recorded as
    // a test so the empty validation arm reads as deliberate rather than forgotten.
    assert!(Action::CleanSystemFlatpak.validate().is_ok());
}

#[test]
fn both_actions_survive_a_json_round_trip() {
    for action in [
        Action::RemoveSnapRevisions {
            revisions: vec!["brave:658".to_string(), "mytest:x1".to_string()],
        },
        Action::CleanSystemFlatpak,
    ] {
        let request = Request::new(action.clone());
        let json = serde_json::to_string(&request).expect("must serialise");
        let parsed = parse_request(&json).expect("must parse back");
        assert_eq!(parsed.action, action);
    }
}

#[test]
fn the_action_names_are_stable() {
    // They appear in the audit trail, so changing one silently would break the record.
    assert_eq!(
        Action::RemoveSnapRevisions {
            revisions: vec!["a:1".to_string()]
        }
        .name(),
        "remove_snap_revisions"
    );
    assert_eq!(Action::CleanSystemFlatpak.name(), "clean_system_flatpak");
}
