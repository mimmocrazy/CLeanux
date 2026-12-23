#!/usr/bin/env bash
# Builds real_scans.rs without shared libraries, so one file runs on every distribution, and
# prints its path.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
target=x86_64-unknown-linux-gnu
RUSTFLAGS='-C target-feature=+crt-static' cargo build --quiet --locked \
	--package cleanux-updates --example real_scans --target "$target" --target-dir target/probe
echo "$PWD/target/probe/$target/debug/examples/real_scans"
