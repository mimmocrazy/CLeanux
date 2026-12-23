//! Holding an uninstall to the list the user confirmed.
//!
//! Removing one package takes everything that depends on it along. The app shows that list
//! before asking for a password; this is where the helper checks that the package manager's plan
//! is still the same list.

#[cfg(test)]
#[path = "../../../../tests/phase-63/helper_removal_drift.rs"]
mod helper_removal_drift;

/// Why `planned` is not what the user agreed to, or `None` when the two are the same set.
///
/// A shorter plan is refused as well as a longer one: either way the system is no longer the one
/// that was described to the user.
pub(crate) fn drift_from_confirmed(planned: &[String], confirmed: &[String]) -> Option<String> {
    let missing_from = |names: &[String], other: &[String]| {
        names
            .iter()
            .filter(|name| !other.contains(name))
            .cloned()
            .collect::<Vec<_>>()
            .join(", ")
    };
    let added = missing_from(planned, confirmed);
    let gone = missing_from(confirmed, planned);

    let change = match (added.is_empty(), gone.is_empty()) {
        (true, true) => return None,
        (false, true) => format!("it would now also remove {added}"),
        (true, false) => format!("it would no longer remove {gone}"),
        (false, false) => {
            format!("it would now also remove {added}, and no longer remove {gone}")
        }
    };

    Some(format!(
        "This uninstall is not the one you confirmed: {change}. Nothing was removed. Open the \
         uninstall again to review the current list."
    ))
}
