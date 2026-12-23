//! Prints the grouped application list from the live `/proc`.
//!
//! A development aid, not a test: the test suite runs against captured fixtures so it stays
//! repeatable, which means nothing in it ever exercises the real reader. This closes that
//! gap when you need to check the heuristics against whatever is running right now.
//!
//! ```sh
//! cargo run -p cleanux-procs --example list
//! ```

use cleanux_procs::{desktop_directories, group_processes, DesktopIndex, ProcSource, ProcfsSource};

fn main() {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/root".to_string());
    let index = DesktopIndex::from_dirs(&desktop_directories(std::path::Path::new(&home)));
    let source = ProcfsSource::default();

    let started = std::time::Instant::now();
    let processes = source.snapshot();
    let groups = group_processes(&processes, &index);
    let elapsed = started.elapsed();

    println!(
        "{} processes -> {} applications, {} desktop entries, in {:?}\n",
        processes.len(),
        groups.len(),
        index.len(),
        elapsed
    );

    for group in groups.iter().take(15) {
        let approximate = if group.memory_exact { "" } else { " (approx)" };
        println!(
            "{:>9} MB{}  {:<28} {:>2} procs  [{:?}] {:?}",
            group.memory_kilobytes / 1024,
            approximate,
            group.name,
            group.processes.len(),
            group.signal,
            group.origin
        );
    }
}
