#!/usr/bin/env bash
#
# CLeanux — installs the privileged helper and its polkit policy for an AppImage install.
#
# The AppImage cannot host the privileged helper itself: polkit requires a static,
# pre-registered executable path (see the embedded policy's
# `org.freedesktop.policykit.exec.path` below), which an AppImage's per-run mount point can't
# provide. This script installs the exact same two artifacts, at the exact same paths, that
# the .deb installs automatically through dpkg — the only difference is a human runs this once,
# explicitly, rather than dpkg doing it silently during package install. Every unprivileged
# feature works in the AppImage without this step; only privileged actions (routed through
# `pkexec`) need it. See docs/phases/phase-36.md for the full rationale.
#
# Usage: sudo ./install-helper.sh /path/to/cleanux-helper
#
# The `cleanux-helper` binary and the polkit policy file are downloaded separately, from the
# same GitHub Release as the AppImage — both are published as their own release assets (see
# release.yml) so this script has no dependency on the rest of the repository being present.
# Phase 43: this script used to embed a byte-identical copy of
# packaging/polkit/org.cleanux.helper.policy in a heredoc; that copy is gone now, and the file
# alongside this script (downloaded from the same release) is the only one that exists.

set -euo pipefail

HELPER_DIR=/usr/libexec/cleanux
HELPER_BIN="$HELPER_DIR/cleanux-helper"
POLICY_DIR=/usr/share/polkit-1/actions
POLICY_FILE=org.cleanux.helper.policy
# Silverblue, Bluefin and the like: /usr is read-only there and /usr/local is not. The second
# policy has the same rules, for that path.
if [ -e /run/ostree-booted ]; then
	HELPER_DIR=/usr/local/libexec/cleanux
	HELPER_BIN="$HELPER_DIR/cleanux-helper"
	POLICY_DIR=/etc/polkit-1/actions
	POLICY_FILE=org.cleanux.helper.local.policy
fi

if [ "$EUID" -ne 0 ]; then
	echo "Run this with sudo — it writes to $HELPER_DIR and $POLICY_DIR." >&2
	exit 1
fi

SOURCE_BIN="${1:-}"
if [ -z "$SOURCE_BIN" ] || [ ! -f "$SOURCE_BIN" ]; then
	echo "Usage: sudo $0 /path/to/cleanux-helper" >&2
	echo "Download cleanux-helper from the same GitHub Release as the AppImage." >&2
	exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
POLICY_SRC="$SCRIPT_DIR/$POLICY_FILE"
if [ ! -f "$POLICY_SRC" ]; then
	echo "error: $POLICY_SRC not found — download it from the same release as $0" >&2
	exit 1
fi

install -d -m 0755 "$HELPER_DIR" "$POLICY_DIR"
# pkexec refuses to run a binary that is not root-owned and not writable only by root — the
# ownership below is a security requirement, not tidiness. Same rule the Makefile's own
# `install-helper` target enforces for a source/dev install.
install -m 0755 -o root -g root "$SOURCE_BIN" "$HELPER_BIN"

install -m 0644 -o root -g root "$POLICY_SRC" "$POLICY_DIR/$POLICY_FILE"

# polkit watches the folders that were there when it started, and /etc/polkit-1/actions often was
# not. Without this it learns of the policy only after a restart.
if [ "$POLICY_DIR" = /etc/polkit-1/actions ]; then
	systemctl reload polkit 2>/dev/null || systemctl try-restart polkit 2>/dev/null || true
fi

echo "Installed. Verify polkit sees it: pkaction | grep cleanux"
