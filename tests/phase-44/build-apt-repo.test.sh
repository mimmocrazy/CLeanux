#!/usr/bin/env bash
# Phase 44 — scripts/build-apt-repo.sh, end to end, entirely inside temp directories.
#
# Isolation (CLAUDE.md's test-isolation rule): everything lives under a mktemp'd workdir —
# a throwaway GNUPGHOME with a freshly generated, never-reused key; a hand-assembled fixture
# .deb (not a real CLeanux build); a fake apt repo root; and a fully sandboxed apt-get
# invocation pointed at file:// with every state/cache directory redirected into the same
# temp tree. Nothing here touches the real machine's GNUPGHOME, /etc/apt, or dpkg status.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$REPO_ROOT/scripts/build-apt-repo.sh"
CODENAME="stable"

WORKDIR="$(mktemp -d)"
cleanup() { rm -rf "$WORKDIR"; }
trap cleanup EXIT

pass() { echo "  ok  - $1"; }
fail() {
	echo "FAIL - $1" >&2
	exit 1
}

echo "== Phase 44: build-apt-repo.sh =="

# --- 1. Ephemeral signing key, isolated GNUPGHOME -------------------------------------------
export GNUPGHOME="$WORKDIR/gnupg"
mkdir -m 700 "$GNUPGHOME"
gpg --batch --quiet --gen-key <<EOF
%no-protection
Key-Type: RSA
Key-Length: 2048
Subkey-Type: RSA
Subkey-Length: 2048
Name-Real: Phase 44 Test Key
Name-Email: phase44-test@example.invalid
Expire-Date: 0
%commit
EOF
KEYID="$(gpg --batch --list-secret-keys --with-colons | awk -F: '/^sec/ {print $5; exit}')"
[ -n "$KEYID" ] || fail "could not determine ephemeral key ID"
pass "ephemeral GPG key generated ($KEYID)"

# --- 2. Fixture .deb, hand-assembled --------------------------------------------------------
PKG_ROOT="$WORKDIR/pkgroot"
mkdir -p "$PKG_ROOT/DEBIAN" "$PKG_ROOT/usr/bin"
cat >"$PKG_ROOT/DEBIAN/control" <<EOF
Package: cleanux-fixture
Version: 9.9.9
Architecture: amd64
Maintainer: Phase 44 Test <phase44-test@example.invalid>
Description: Fixture package for build-apt-repo.sh's own test — not a real CLeanux build.
EOF
echo '#!/bin/sh' >"$PKG_ROOT/usr/bin/cleanux-fixture"
chmod +x "$PKG_ROOT/usr/bin/cleanux-fixture"
FIXTURE_DEB="$WORKDIR/cleanux-fixture_9.9.9_amd64.deb"
dpkg-deb --build --root-owner-group "$PKG_ROOT" "$FIXTURE_DEB" >/dev/null
pass "fixture .deb built"

# --- 3. Fake repo root, run the script ------------------------------------------------------
REPO_DIR="$WORKDIR/cleanux-apt"
mkdir -p "$REPO_DIR/pool/main/c/cleanux"
cp "$FIXTURE_DEB" "$REPO_DIR/pool/main/c/cleanux/"

"$SCRIPT" "$REPO_DIR" "$CODENAME" "$KEYID" >"$WORKDIR/script.log" 2>&1 ||
	fail "build-apt-repo.sh exited non-zero — log:
$(cat "$WORKDIR/script.log")"
pass "build-apt-repo.sh ran successfully"

DIST_DIR="$REPO_DIR/dists/$CODENAME"

# --- 4. Packages index is well-formed --------------------------------------------------------
[ -f "$DIST_DIR/main/binary-amd64/Packages" ] || fail "Packages not generated"
grep -q "^Package: cleanux-fixture$" "$DIST_DIR/main/binary-amd64/Packages" || fail "Packages missing fixture entry"
grep -q "^Version: 9.9.9$" "$DIST_DIR/main/binary-amd64/Packages" || fail "Packages missing fixture version"
[ -f "$DIST_DIR/main/binary-amd64/Packages.gz" ] || fail "Packages.gz not generated"
pass "Packages index lists the fixture package"

# --- 5. Release/InRelease exist and verify against the ephemeral key ------------------------
[ -f "$DIST_DIR/Release" ] || fail "Release not generated"
[ -f "$DIST_DIR/InRelease" ] || fail "InRelease not generated"
[ -f "$DIST_DIR/Release.gpg" ] || fail "Release.gpg not generated"

gpg --batch --verify "$DIST_DIR/Release.gpg" "$DIST_DIR/Release" 2>"$WORKDIR/verify-detached.log" ||
	fail "detached signature (Release.gpg) failed to verify — log:
$(cat "$WORKDIR/verify-detached.log")"
pass "Release.gpg verifies against the ephemeral key"

gpg --batch --verify "$DIST_DIR/InRelease" 2>"$WORKDIR/verify-clearsign.log" ||
	fail "InRelease (clearsigned) failed to verify — log:
$(cat "$WORKDIR/verify-clearsign.log")"
pass "InRelease verifies against the ephemeral key"

[ -f "$REPO_DIR/cleanux-archive-keyring.asc" ] || fail "public keyring not exported"
pass "public keyring exported"

# --- 6. A real apt-get, fully sandboxed, accepts the repo as valid ---------------------------
# [trusted=yes] deliberately skips apt's own signature check here — steps 5 above already
# proved the signatures are cryptographically valid; this step's only job is proving the
# *shape* of the repo (Packages/Release layout, field syntax) is something real apt accepts,
# not re-proving the signing.
APT_ROOT="$WORKDIR/aptroot"
mkdir -p "$APT_ROOT/etc/apt/sources.list.d" "$APT_ROOT/etc/apt/apt.conf.d" \
	"$APT_ROOT/etc/apt/preferences.d" "$APT_ROOT/var/lib/apt/lists/partial" \
	"$APT_ROOT/var/cache/apt/archives/partial" "$APT_ROOT/var/lib/dpkg"
touch "$APT_ROOT/var/lib/dpkg/status"
echo "deb [trusted=yes] file://$REPO_DIR $CODENAME main" >"$APT_ROOT/sources.list"

apt-get \
	-o "Dir::Etc::sourcelist=$APT_ROOT/sources.list" \
	-o "Dir::Etc::sourceparts=$APT_ROOT/etc/apt/sources.list.d" \
	-o "Dir::Etc::preferencesparts=$APT_ROOT/etc/apt/preferences.d" \
	-o "Dir::State::lists=$APT_ROOT/var/lib/apt/lists" \
	-o "Dir::State::status=$APT_ROOT/var/lib/dpkg/status" \
	-o "Dir::Cache::archives=$APT_ROOT/var/cache/apt/archives" \
	update >"$WORKDIR/apt-update.log" 2>&1 ||
	fail "sandboxed apt-get update rejected the repo — log:
$(cat "$WORKDIR/apt-update.log")"
pass "sandboxed apt-get update accepts the repo"

apt-get \
	-o "Dir::Etc::sourcelist=$APT_ROOT/sources.list" \
	-o "Dir::Etc::sourceparts=$APT_ROOT/etc/apt/sources.list.d" \
	-o "Dir::Etc::preferencesparts=$APT_ROOT/etc/apt/preferences.d" \
	-o "Dir::State::lists=$APT_ROOT/var/lib/apt/lists" \
	-o "Dir::State::status=$APT_ROOT/var/lib/dpkg/status" \
	-o "Dir::Cache::archives=$APT_ROOT/var/cache/apt/archives" \
	install --print-uris -y cleanux-fixture >"$WORKDIR/apt-install.log" 2>&1 ||
	fail "sandboxed apt-get could not resolve the fixture package — log:
$(cat "$WORKDIR/apt-install.log")"
grep -q "cleanux-fixture_9.9.9_amd64.deb" "$WORKDIR/apt-install.log" ||
	fail "apt-get did not resolve the expected fixture .deb"
pass "sandboxed apt-get resolves and would install the fixture package"

# --- 7. Re-running regenerates cleanly (idempotency / self-healing) -------------------------
"$SCRIPT" "$REPO_DIR" "$CODENAME" "$KEYID" >/dev/null 2>&1 ||
	fail "second run of build-apt-repo.sh failed (should be idempotent)"
pass "script re-runs cleanly against an already-built repo"

echo "== all checks passed =="
