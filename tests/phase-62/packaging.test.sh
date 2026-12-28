#!/usr/bin/env bash
# Run the release's checksum step against disposable local assets. What used to follow here, the
# README's commands for the helper, is now done by the installer: tests/phase-65/installer.sh.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
mkdir -p target/release/bundle/{deb,appimage,rpm} packaging/polkit scripts
for f in target/release/bundle/deb/test.deb target/release/bundle/appimage/test.AppImage \
    target/release/bundle/rpm/test.rpm target/release/{cleanux-helper,THIRD-PARTY-NOTICES} \
    scripts/install.sh packaging/install-helper.sh packaging/polkit/org.cleanux.helper{,.local}.policy
do
    printf 'fixture for %s\n' "$f" > "$f"
done

awk '/name: Generate checksums/ {step=1; next}
     step && /run: \|/ {body=1; next}
     body && /^      [^ ]/ {exit}
     body {sub(/^          /,""); print}' "$repo/.github/workflows/release.yml" > generate.sh
bash -e generate.sh
cp target/release/{cleanux-helper,THIRD-PARTY-NOTICES} scripts/install.sh packaging/install-helper.sh packaging/polkit/*.policy .
for f in cleanux-helper THIRD-PARTY-NOTICES install.sh install-helper.sh org.cleanux.helper{,.local}.policy; do
    grep -Fxq "$(sha256sum "$f")" SHA256SUMS || { echo "Missing checksum for $f"; exit 1; }
done

rm packaging/polkit/org.cleanux.helper.policy
if bash -e generate.sh >/dev/null 2>&1; then
    echo 'Generation succeeded without the required policy'
    exit 1
fi
echo 'Release checksum checks passed'
