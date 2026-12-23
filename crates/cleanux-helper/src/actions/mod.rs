//! One submodule per domain of privileged action, so `main.rs` stays a dispatcher.
//!
//! This is a pure file-layout split: the `Action` whitelist, the validation each action
//! re-runs, the absolute binary paths, and every `SAFETY` comment moved here unchanged. See
//! `docs/phases/phase-43.md` for why this split happened and what it deliberately left alone.

pub(crate) mod apt;
pub(crate) mod dnf;
pub(crate) mod docker;
pub(crate) mod filesystem;
pub(crate) mod network;
pub(crate) mod packages;
pub(crate) mod pacman;
pub(crate) mod processes;
pub(crate) mod removal;
pub(crate) mod systemd;
