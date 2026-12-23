//! Phase 7 — regression guards for two protocol issues a deep review of the project found.
//!
//! Neither was reachable with the list as it stands today, which is exactly why they are
//! worth pinning: both would first bite the day somebody adds an entry.

use cleanux_protocol::{is_protected_unit, validate_unit_name, PROTECTED_UNITS};

/// Every protected unit stays protected however it is spelled.
///
/// The template arm used to compare with `==` against a stem that had already been
/// lowercased, so a mixed-case template entry — `NetworkManager@`, say — would have
/// protected nothing at all. Instance stripping and case folding now agree.
#[test]
fn protection_survives_any_capitalisation() {
    for protected in PROTECTED_UNITS {
        let spelled = if let Some(base) = protected.strip_suffix('@') {
            // A template only ever arrives with an instance attached.
            format!("{}@INSTANCE1.service", base.to_ascii_uppercase())
        } else {
            format!("{}.service", protected.to_ascii_uppercase())
        };

        assert!(
            is_protected_unit(&spelled),
            "{spelled} must be protected, like {protected}"
        );
    }
}

#[test]
fn a_template_instance_is_matched_case_insensitively() {
    assert!(is_protected_unit("GeTtY@TTY1.service"));
    assert!(is_protected_unit("getty@tty1.service"));
    assert!(is_protected_unit("Serial-Getty@ttyS0.service"));
}

#[test]
fn an_ordinary_unit_is_still_not_protected() {
    // The guard above must not have turned into "everything matches".
    assert!(!is_protected_unit("cups.service"));
    assert!(!is_protected_unit("BLUETOOTH.service"));
}

/// A backslash is refused as a backslash, not as a stray character.
///
/// It used to be listed as an allowed byte in the charset check and rejected two lines
/// below, so removing the later check — or reordering the two — would have quietly made
/// `dev-disk\x2dby.service` a valid name with two spellings. The message is the assertion:
/// it is the one that says why.
#[test]
fn a_backslash_is_refused_with_the_reason_that_explains_it() {
    let refused = validate_unit_name("dev-disk\\x2dby.service").expect_err("must be refused");

    assert!(
        refused.contains("backslash"),
        "the refusal should name the backslash: {refused}"
    );
}

#[test]
fn the_charset_still_refuses_other_stray_characters() {
    let refused = validate_unit_name("net work.service").expect_err("must be refused");

    assert!(
        refused.contains("not valid in a unit name"),
        "unexpected refusal: {refused}"
    );
}

#[test]
fn the_ordinary_names_are_still_accepted() {
    assert!(validate_unit_name("cups.service").is_ok());
    assert!(validate_unit_name("getty@tty1.service").is_ok());
    assert!(validate_unit_name("apt-daily.timer").is_ok());
}
