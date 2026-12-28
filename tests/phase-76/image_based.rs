//! Phase 76 — dnf is there on Silverblue and Bluefin, and cannot be used.

use cleanux_distro::{dnf_available, dnf_manages, image_based};

#[test]
fn dnf_manages_a_fedora_made_of_packages_only() {
    assert!(dnf_manages(true, false));
    assert!(!dnf_manages(true, true), "an image is not updated by dnf");
    assert!(!dnf_manages(false, false));
    assert!(!dnf_manages(false, true));
}

#[test]
fn an_image_based_machine_never_offers_dnf() {
    // Whatever machine runs this: the two answers must agree.
    assert!(!(image_based() && dnf_available()));
}
