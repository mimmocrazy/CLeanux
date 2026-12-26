#!/usr/bin/env bash
# Phase 72 — the packages under names without the version: same bytes, listed, and never in the
# way of who looks for the versioned ones (the installer, the package repositories).
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
fail() { echo "not ok - $1"; exit 1; }
release="$work/release"
mkdir "$release"
cd "$release"
versioned=(CLeanux_9.8.7_amd64.deb CLeanux-9.8.7-1.x86_64.rpm CLeanux_9.8.7_amd64.AppImage)
fixed=(CLeanux_amd64.deb CLeanux_x86_64.rpm CLeanux_amd64.AppImage)
for name in "${versioned[@]}" install.sh; do echo "this is $name" >"$name"; done
sha256sum -- * >"$work/sums" && mv "$work/sums" SHA256SUMS
cp -r "$release" "$work/altered"
cp -r "$release" "$work/two"
cp -r "$release" "$work/none"

bash "$repo/scripts/fixed-names.sh" "$release"
for i in 0 1 2; do cmp "${versioned[$i]}" "${fixed[$i]}" || fail "${fixed[$i]} is another file"; done
sha256sum --check --strict --quiet SHA256SUMS || fail 'the list does not match'
[[ "$(wc -l <SHA256SUMS)" == 7 ]] || fail 'the list has not one line for each file'
echo 'ok  - three copies with the same bytes, all in the list'

if bash "$repo/scripts/fixed-names.sh" "$release" 2>/dev/null; then fail 'it runs twice'; fi
echo altered >>"$work/altered/${versioned[0]}"
if bash "$repo/scripts/fixed-names.sh" "$work/altered" >/dev/null 2>&1; then fail 'an altered file is copied'; fi
(cd "$work/two" && echo later >CLeanux_9.9.0_amd64.deb)
if bash "$repo/scripts/fixed-names.sh" "$work/two" 2>/dev/null; then fail 'two versions are taken for one'; fi
(cd "$work/none" && rm CLeanux-9.8.7-1.x86_64.rpm && sed -i /rpm/d SHA256SUMS)
if bash "$repo/scripts/fixed-names.sh" "$work/none" 2>/dev/null; then fail 'a missing package passes'; fi
echo 'ok  - done twice, altered, doubled or missing files stop it'

# The installer's own expression, read from it.
want="$(grep -oP "asset_named '\K[^']+" "$repo/scripts/install.sh")"
[[ "$(awk -v want="^$want\$" '$2 ~ want {print $2}' SHA256SUMS)" == "${versioned[2]}" ]] || fail 'the installer finds more than one AppImage'
# The patterns of the repositories' workflow, read from it.
found="$(grep -oP -- "--pattern '\K[^']+" "$repo/.github/workflows/publish-apt.yml" | while read -r pattern; do compgen -G "$pattern"; done | sort)"
[[ "$found" == "$(printf '%s\n' "${versioned[@]:0:2}" | sort)" ]] || fail "the repositories would take: $found"
echo 'ok  - the installer and the repositories still find one file each, with its version'

# Added after every check of the packages, right before the draft.
awk '/^  [a-z]+:$/ {job=$1} /scripts\/fixed-names.sh/ {at=job; line=NR} /gh release create/ {draft=NR} END {exit !(at == "draft:" && line < draft)}' "$repo/.github/workflows/release.yml" ||
	fail 'the release does not add them in the draft step'
echo 'ok  - the release adds them last, right before the draft'
