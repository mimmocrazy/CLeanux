// Stops an extra console opening on Windows release builds. A no-op on Linux, kept so
// nobody has to remember it if this is ever built elsewhere.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    cleanux_lib::run();
}
