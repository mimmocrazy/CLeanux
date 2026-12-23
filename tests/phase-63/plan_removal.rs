//! Prints the uninstall preview for one package as JSON: `plan_removal <apt|dnf> <package>`.
//!
//! Used by `smoke-test-containers.sh` to compare what the app shows with what the helper does.
//! It only simulates; nothing is ever removed from here.

use cleanux_updates::removal::{plan_apt_removal, plan_dnf_removal};

fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let plan = match arguments.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["apt", name] => plan_apt_removal(name),
        ["dnf", name] => plan_dnf_removal(name, cleanux_protocol::is_dnf_protected),
        _ => panic!("usage: plan_removal <apt|dnf> <package>"),
    };
    match plan {
        Ok(plan) => println!(
            "{}",
            serde_json::to_string(&plan).expect("a plan is plain data")
        ),
        Err(reason) => {
            eprintln!("{reason}");
            std::process::exit(1);
        }
    }
}
