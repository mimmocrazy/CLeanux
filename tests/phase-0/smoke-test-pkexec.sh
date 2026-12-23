#!/usr/bin/env bash
#
# Phase 0 — manual smoke test: full round trip through the privileged helper via polkit.
#
# The automated tests (tests/phase-0/helper_ipc.rs) launch the helper directly, without
# root: they cover the protocol but not privilege elevation. This script exercises the
# missing piece — pkexec, the .policy file, real authentication — which is why it needs a
# human and cannot run in CI.
#
# Usage:  bash tests/phase-0/smoke-test-pkexec.sh
#
# It installs system files, asks before doing so, and can remove them again:
#         bash tests/phase-0/smoke-test-pkexec.sh --uninstall

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
POLICY_TARGET="/usr/share/polkit-1/actions/org.cleanux.helper.policy"
HELPER_TARGET_DIR="/usr/libexec/cleanux"
HELPER_TARGET="$HELPER_TARGET_DIR/cleanux-helper"

green()  { printf '\033[32m%s\033[0m\n' "$*"; }
red()    { printf '\033[31m%s\033[0m\n' "$*"; }
yellow() { printf '\033[33m%s\033[0m\n' "$*"; }

uninstall() {
	yellow "Removing the files this smoke test installed..."
	make -C "$ROOT_DIR" uninstall-helper
	exit 0
}

[[ "${1:-}" == "--uninstall" ]] && uninstall

echo "=== pkexec smoke test — CLeanux Phase 0 ==="
echo
echo "This test installs two system files:"
echo "  $HELPER_TARGET   (the helper binary, root:root 0755)"
echo "  $POLICY_TARGET   (the polkit policy)"
echo
echo "It then invokes the helper via pkexec: an authentication dialog will appear."
echo "To remove everything afterwards: bash $0 --uninstall"
echo
read -r -p "Proceed? [y/N] " answer
[[ "$answer" =~ ^[yY]$ ]] || { echo "Aborted."; exit 0; }

echo
echo "--- 1/3 Building and installing helper and policy ---"
# Delegated to the Makefile: the same target the .deb packaging will use, so this test
# exercises the real installation rather than a second copy of it that could drift.
make -C "$ROOT_DIR" install-helper
[[ -x "$HELPER_TARGET" ]] || { red "FAILED: helper was not installed"; exit 1; }
green "OK: files installed"

echo
echo "--- 2/3 Checking polkit sees the action ---"
if pkaction --action-id org.cleanux.helper.execute >/dev/null 2>&1; then
	green "OK: polkit recognises org.cleanux.helper.execute"
else
	red "FAILED: polkit does not see the action (malformed policy?)"
	exit 1
fi

echo
echo "--- 3/3 Full round trip via pkexec ---"
yellow "An authentication dialog will appear now. Enter your password."
REQUEST='{"protocol_version":2,"action":"ping","echo":"smoke-test"}'
REPLY_JSON="$(echo "$REQUEST" | pkexec "$HELPER_TARGET" || true)"

echo "Response received: $REPLY_JSON"
if [[ "$REPLY_JSON" == *'"status":"ok"'* && "$REPLY_JSON" == *'smoke-test'* ]]; then
	green "OK: the helper replied correctly as root"
else
	red "FAILED: unexpected response"
	exit 1
fi

echo
echo "--- Audit trail in the journal ---"
echo "Audit lines from the helper (if journald collected them):"
journalctl --since "1 minute ago" 2>/dev/null | grep -i "cleanux-helper" || \
	yellow "(nothing found: on some setups pkexec does not forward stderr to the journal)"

echo
green "=== Smoke test passed ==="
echo "Remember to clean up: bash $0 --uninstall"
