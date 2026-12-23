#!/usr/bin/env bash
# Phase 44 (amendment) — scripts/fix-deb-package-name.sh, end to end, entirely in a temp dir.
#
# Discovered while backfilling the apt repo against v1.0.0: Tauri's Debian bundler
# kebab-cases `productName: "CLeanux"` via an acronym-splitting rule that treats "CL" as two
# leading capitals, producing an internal `Package: c-leanux` rather than `cleanux` —
# breaking the documented `sudo apt install cleanux`. This script repackages the .deb without
# touching the app itself; this test proves it does so correctly, plus its no-op path.
#
# Isolation (CLAUDE.md's test-isolation rule): everything lives under a mktemp'd workdir —
# hand-assembled fixture .debs, never a real CLeanux build or the real dpkg status.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$REPO_ROOT/scripts/fix-deb-package-name.sh"

WORKDIR="$(mktemp -d)"
cleanup() { rm -rf "$WORKDIR"; }
trap cleanup EXIT

pass() { echo "  ok  - $1"; }
fail() {
	echo "FAIL - $1" >&2
	exit 1
}

build_fixture() {
	# build_fixture <pkg-name> <out-deb-path>
	local pkg_root
	pkg_root="$(mktemp -d)"
	mkdir -p "$pkg_root/DEBIAN" "$pkg_root/usr/bin"
	cat >"$pkg_root/DEBIAN/control" <<EOF
Package: $1
Version: 1.0.0
Architecture: amd64
Maintainer: Phase 44 Test <phase44-test@example.invalid>
Description: Fixture package for fix-deb-package-name.sh's own test.
EOF
	echo '#!/bin/sh' >"$pkg_root/usr/bin/fixture"
	chmod +x "$pkg_root/usr/bin/fixture"
	dpkg-deb --build --root-owner-group "$pkg_root" "$2" >/dev/null
	rm -rf "$pkg_root"
}

echo "== Phase 44: fix-deb-package-name.sh =="

# --- 1. Mismatched name: rewritten and renamed ----------------------------------------------
CASE1_DIR="$WORKDIR/case1"
mkdir -p "$CASE1_DIR"
build_fixture "c-leanux" "$CASE1_DIR/c-leanux_1.0.0_amd64.deb"

OUT1="$("$SCRIPT" "$CASE1_DIR/c-leanux_1.0.0_amd64.deb" "cleanux")"
[ "$OUT1" = "$CASE1_DIR/cleanux_1.0.0_amd64.deb" ] || fail "unexpected output path: $OUT1"
pass "script printed the expected output path"

[ -f "$OUT1" ] || fail "output .deb was not created"
pass "output .deb exists"

dpkg-deb -f "$OUT1" Package | grep -qx "cleanux" || fail "output .deb's Package field is not 'cleanux'"
pass "output .deb's control Package field rewritten to 'cleanux'"

for field in Conflicts Replaces; do
	dpkg-deb -f "$OUT1" "$field" | grep -qx 'c-leanux' || fail "missing legacy $field"
done
pass "declares the transition from the older standalone package"

dpkg-deb -f "$OUT1" Version | grep -qx "1.0.0" || fail "output .deb lost its Version field"
pass "output .deb's Version field preserved"

dpkg -c "$OUT1" | grep -q "usr/bin/fixture" || fail "output .deb lost its file payload"
pass "output .deb's file payload preserved"

# The original (wrongly-named) file must be left untouched — only a new, correctly-named
# file is produced; nothing here should ever mutate the input.
dpkg-deb -f "$CASE1_DIR/c-leanux_1.0.0_amd64.deb" Package | grep -qx "c-leanux" ||
	fail "original input .deb was mutated"
pass "original input .deb left untouched"

# Install both fixture versions in a disposable dpkg root. Repack with the
# calling user's ownership so this works unprivileged in a user namespace.
ROOT="$WORKDIR/root"
mkdir -p "$ROOT/var/lib/dpkg/updates" "$ROOT/var/lib/dpkg/info"
touch "$ROOT/var/lib/dpkg/status"
isolated_dpkg() {
	dpkg --force-not-root --root="$ROOT" --log="$WORKDIR/dpkg.log" "$@"
}
for deb in "$CASE1_DIR/c-leanux_1.0.0_amd64.deb" "$OUT1"; do
	dir="$(mktemp -d "$WORKDIR/fixture-XXXXXX")"
	dpkg-deb -R "$deb" "$dir"
	dpkg-deb --build "$dir" "$dir.deb" >/dev/null
	isolated_dpkg --install "$dir.deb"
done
dpkg-query --admindir="$ROOT/var/lib/dpkg" -S /usr/bin/fixture | grep -Fxq 'cleanux: /usr/bin/fixture'
isolated_dpkg --purge cleanux
[[ ! -e "$ROOT/usr/bin/fixture" ]] || fail "stale file after purge"
pass "the legacy package upgrades cleanly and the new package purges its files"

# --- 2. Already-correct name: copied through, filename normalised, no rebuild needed --------
CASE2_DIR="$WORKDIR/case2"
mkdir -p "$CASE2_DIR"
build_fixture "cleanux" "$CASE2_DIR/some-other-name.deb"

OUT2="$("$SCRIPT" "$CASE2_DIR/some-other-name.deb" "cleanux")"
[ "$OUT2" = "$CASE2_DIR/cleanux_1.0.0_amd64.deb" ] || fail "unexpected output path for already-correct case: $OUT2"
[ -f "$OUT2" ] || fail "output .deb was not created for already-correct case"
dpkg-deb -f "$OUT2" Package | grep -qx "cleanux" || fail "already-correct case lost its Package field"
pass "already-correct package name is copied through under the conventional filename"

# --- 3. Missing input file: fails loudly, not silently ---------------------------------------
if "$SCRIPT" "$WORKDIR/does-not-exist.deb" "cleanux" >/dev/null 2>&1; then
	fail "script should have failed on a missing input file"
fi
pass "missing input file is rejected"

echo "== all checks passed =="
