#!/usr/bin/env bash
# Verify both signature formats and APT's trust decision on the tested DEB.
set -euo pipefail
export LC_ALL=C
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
work=$(mktemp -d)
export GNUPGHOME="$work/keys"
trap 'gpgconf --kill gpg-agent || true; rm -rf -- "$work"' EXIT
repo="$work/repo"
mkdir -m 700 "$GNUPGHOME"
mkdir -p "$repo/pool/main/c/cleanux" "$work/empty" "$work/cache/archives/partial"
cp "$here/candidate.deb" "$repo/pool/main/c/cleanux/"
gpg --batch --pinentry-mode loopback --passphrase '' --quick-generate-key \
    'CLeanux disposable QA <qa@example.invalid>' rsa3072 sign 1d
key=$(gpg --batch --with-colons --list-secret-keys | awk -F: '$1=="fpr" && !found {print $10; found=1}')
[[ $key =~ ^[0-9A-F]{40}$ ]]
bash "$root/scripts/build-apt-repo.sh" "$repo" stable "$key"
dist="$repo/dists/stable"
gpg --batch --dearmor -o "$work/qa.gpg" "$repo/cleanux-archive-keyring.asc"
gpgv --keyring "$work/qa.gpg" "$dist/Release.gpg" "$dist/Release"
gpgv --keyring "$work/qa.gpg" "$dist/InRelease"
echo "deb [signed-by=$work/qa.gpg] file:$repo stable main" > "$work/sources.list"
touch "$work/status"
options=(-o "Dir::Etc::sourcelist=$work/sources.list" -o "Dir::Etc::sourceparts=$work/empty"
         -o "Dir::State::status=$work/status" -o "Dir::Cache=$work/cache"
         -o "APT::Update::Error-Mode=any" -o "Acquire::Languages=none")
mkdir -p "$work/good/partial" "$work/bad/partial"
apt-get "${options[@]}" -o "Dir::State::lists=$work/good" update
apt-cache "${options[@]}" -o "Dir::State::lists=$work/good" show cleanux=1.1.0 > "$work/package"
digest=$(sha256sum "$here/candidate.deb" | cut -d' ' -f1)
grep -Fxq "SHA256: $digest" "$work/package"
echo "PASS APT verified both signatures and indexed the candidate"
sed -i 's/^Origin: CLeanux$/Origin: Modified/' "$dist/InRelease"
grep -Fxq 'Origin: Modified' "$dist/InRelease"
if apt-get "${options[@]}" -o "Dir::State::lists=$work/bad" update > "$work/negative.log" 2>&1; then
    echo "APT accepted modified metadata" >&2
    exit 1
fi
grep -Ei 'BADSIG|bad signature|invalid signature|signatures were invalid' "$work/negative.log" ||
    { cat "$work/negative.log"; exit 1; }
echo "PASS APT rejected altered metadata"
