#!/usr/bin/env bash
# Phase 69: signing the RPM, and the Fedora repository made from it. Fixture packages, keys made
# for this run and a web server on this computer in place of GitHub, all in a temporary folder.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
[[ -n "${IN_TOOLS:-}" ]] ||
	exec "$repo/tests/support/with-repo-tools.sh" env IN_TOOLS=1 bash "$repo/tests/phase-69/rpm-repo.test.sh"

work="$(mktemp -d)"
server=
trap '[[ -z "$server" ]] || kill "$server"; gpgconf --kill all || true; rm -rf "$work"' EXIT
ok() { echo "  ok  - $1"; }
fail() {
	echo "FAIL - $1" >&2
	[[ ! -f "$work/log" ]] || cat "$work/log" >&2
	exit 1
}

export GNUPGHOME="$work/gnupg"
mkdir -m 700 "$GNUPGHOME"
for who in release stranger; do
	gpg --batch --quiet --passphrase '' --quick-gen-key "Phase 69 <$who@example.invalid>" ed25519 sign never
done
fingerprint() { gpg --batch --list-secret-keys --with-colons "$1@example.invalid" | awk -F: '/^fpr/ {print $10; exit}'; }
key="$(fingerprint release)"
stranger="$(fingerprint stranger)"
gpg --batch --armor --export "$key" >"$work/key.asc"

mkdir "$work/web"
cp -r "$repo/assets/store" "$work/web/"
python3 -u - "$work/web" >"$work/port" 2>/dev/null <<'PY' &
import functools, http.server, sys
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=sys.argv[1])
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
print(server.server_port)
server.serve_forever()
PY
server=$!
for _ in {1..50}; do
	[[ ! -s "$work/port" ]] || break
	sleep 0.1
done
site="http://127.0.0.1:$(<"$work/port")"

# package VERSION [with-card] — an unsigned one, in $work/built
package() {
	local root="$work/tree-$1" size
	mkdir -p "$root"/{usr/bin,usr/share/applications,usr/share/metainfo,etc/pki/rpm-gpg} "$work/built"
	printf '#!/bin/sh\necho %s\n' "$1" >"$root/usr/bin/cleanux"
	chmod 755 "$root/usr/bin/cleanux"
	cp "$work/key.asc" "$root/etc/pki/rpm-gpg/RPM-GPG-KEY-cleanux"
	sed 's/{{{comment}}}/A fixture/; s/{{{exec}}}/cleanux/; s/{{{icon}}}/cleanux/' \
		"$repo/packaging/linux/cleanux.desktop.hbs" >"$root/usr/share/applications/cleanux.desktop"
	for size in 48 64 128; do
		install -Dm644 "$repo/src-tauri/icons/${size}x$size.png" \
			"$root/usr/share/icons/hicolor/${size}x$size/apps/cleanux.png"
	done
	if [[ "${2:-}" == with-card ]]; then
		sed -e "s#https://raw.githubusercontent.com/mimmocrazy/CLeanux/main/assets#$site#" \
			-e 's#>CLeanux.desktop<#>cleanux.desktop<#' \
			"$repo/packaging/linux/org.cleanux.app.metainfo.xml" \
			>"$root/usr/share/metainfo/org.cleanux.app.metainfo.xml"
	fi
	cat >"$work/fixture.spec" <<-SPEC
		Name: cleanux
		Version: $1
		Release: 1
		Summary: Fixture for the repository
		License: Apache-2.0
		%description
		Fixture
		%install
		cp -a $root/. %{buildroot}/
		%files
		/*
	SPEC
	rpmbuild -bb --quiet --target x86_64 --define "_topdir $work/rpmbuild" --define '__os_install_post %{nil}' \
		--define "_rpmdir $work/built" --define '_build_name_fmt %%{NAME}-%%{VERSION}.rpm' \
		"$work/fixture.spec" >"$work/log" 2>&1 || fail 'the fixture is not built'
}
# On the real package, which does not record the size of its archive, rpm2cpio 4.18 writes all of it
# and then ends in error. Here it always does.
mkdir "$work/bin"
printf '#!/bin/sh\n%s "$@"\nexit 1\n' "$(command -v rpm2cpio)" >"$work/bin/rpm2cpio"
chmod 755 "$work/bin/rpm2cpio"
export PATH="$work/bin:$PATH"

sign() { "$repo/scripts/sign-rpm.sh" "$1" "${2:-$key}" >"$work/log" 2>&1; }
accepts() { "$repo/scripts/check-rpm-signature.sh" "$work/key.asc" "$1" >"$work/log" 2>&1; }

# --- Signing ---------------------------------------------------------------------------------------
package 9.9.8
package 9.9.9 with-card
package 9.9.10 with-card
one="$work/built/cleanux-9.9.8.rpm"
if accepts "$one"; then fail 'a package without a signature passes'; fi
cp "$one" "$work/unsigned.rpm"
if sign "$one" "$stranger"; then fail 'signed with another key than the one the package brings'; fi
cmp -s "$one" "$work/unsigned.rpm" || fail 'a refused package was changed'
ok 'a package is signed only with the key it brings'
for version in 9.9.8 9.9.9 9.9.10; do
	sign "$work/built/cleanux-$version.rpm" || fail "$version is not signed"
	accepts "$work/built/cleanux-$version.rpm" || fail "$version is refused"
done
ok 'and then it passes the check'
cp "$one" "$work/altered.rpm"
printf 'x' | dd of="$work/altered.rpm" bs=1 seek=$(($(stat -c %s "$one") - 200)) conv=notrunc status=none
if accepts "$work/altered.rpm"; then fail 'an altered package passes'; fi
cp "$work/unsigned.rpm" "$work/stranger.rpm"
rpmsign --define "_gpg_name $stranger" --define "__gpg /usr/bin/gpg" --addsign "$work/stranger.rpm" >"$work/log" 2>&1
if accepts "$work/stranger.rpm"; then fail "somebody else's signature passes"; fi
ok "altered, or signed by somebody else, it does not"

# --- The repository ----------------------------------------------------------------------------------
root="$work/site"
packages="$root/rpm/x86_64"
data="$packages/repodata"
build() { "$repo/scripts/build-rpm-repo.sh" "$root" "$key" >"$work/log" 2>&1; }
mkdir -p "$packages"
if build; then fail 'an empty repository is published'; fi
cp "$one" "$packages/"
build || fail 'a repository whose package has no card is still published'
if grep -q appstream "$data/repomd.xml"; then fail 'a catalogue without a card'; fi
ok 'a package without a card gives a repository without a catalogue'
for bad in unsigned altered stranger; do
	cp "$work/$bad.rpm" "$packages/bad.rpm"
	before="$(sha256sum "$data/repomd.xml")"
	if build; then fail "a package that is $bad gets into the repository"; fi
	[[ "$(sha256sum "$data/repomd.xml")" == "$before" ]] || fail 'the index was changed all the same'
	rm "$packages/bad.rpm"
done
ok 'unsigned, altered or foreign packages stop the publication before the index changes'

cp "$work"/built/cleanux-9.9.{9,10}.rpm "$packages/"
build || fail 'the repository is not built'
primary="$(gunzip -c "$data/primary.xml.gz" 2>/dev/null || zstd -dc "$data"/primary.xml.zst)"
for version in 9.9.8 9.9.9 9.9.10; do
	file="cleanux-$version.rpm"
	grep -qF "$(sha256sum "$packages/$file" | cut -d' ' -f1)" <<<"$primary" || fail "$file is not in the index"
	grep -qF "location href=\"$file\"" <<<"$primary" || fail "$file is not where the index says"
done
ok 'the index lists every package, by its checksum'
gpg --batch --verify "$data/repomd.xml.asc" "$data/repomd.xml" 2>/dev/null || fail 'the signature is wrong'
for file in primary appstream appstream-icons; do
	grep -q "<data type=\"$file\">" "$data/repomd.xml" || fail "$file is not in the signed list"
done
for file in appstream.xml.gz appstream-icons.tar.gz; do
	[[ -s "$data/$file" ]] || fail "$file is missing"
	grep -qF "$(sha256sum "$data/$file" | cut -d' ' -f1)" "$data/repomd.xml" || fail "$file is not signed for"
done
ok 'the signed list covers the index and the catalogue'

# --- The store catalogue ------------------------------------------------------------------------------
xml="$work/appstream.xml"
gunzip -c "$data/appstream.xml.gz" >"$xml"
[[ "$(grep -c '<component[ >]' "$xml")" == 1 && "$(grep -c '<pkgname>cleanux</pkgname>' "$xml")" == 1 ]] ||
	fail 'the catalogue has to list one app, with its package'
grep -q '<name>CLeanux</name>' "$xml" || fail 'the name is missing'
grep -q '<release [^>]*version="'"$(jq -r .version "$repo/package.json" 2>/dev/null || sed -n 's/^  "version": "\(.*\)",/\1/p' "$repo/package.json")" "$xml" || fail 'this version is missing'
grep -q '<components [^>]*origin="cleanux"' "$xml" || fail 'the store looks for the logos under the name of the repository'
[[ "$(grep -c 'type="source"' "$xml")" == 5 ]] || fail 'not five screenshots'
if grep -E '<(image|icon type="remote") ' "$xml" | grep -vq '>https://mimmocrazy.github.io/cleanux-apt/media/org/cleanux/app/'; then
	fail 'an image without its whole address'
fi
images=0
while read -r path; do
	[[ -s "$root/media/$path" ]] || fail "listed but not published: $path"
	images=$((images + 1))
done < <(grep -oE 'org/cleanux/app/[^<]+\.png' "$xml")
[[ "$images" -ge 25 ]] || fail "only $images images listed"
ok "it has the app, its package and $images images, all published"
for size in 48x48 64x64 128x128; do
	tar -tf "$data/appstream-icons.tar.gz" | grep -qx "./$size/org.cleanux.app.png" || fail "no $size logo"
done
ok 'and the logo in every size'

before="$(sha256sum "$data"/appstream*)"
build || fail 'the second run failed'
[[ "$(sha256sum "$data"/appstream*)" == "$before" ]] || fail 'a second run gives another catalogue'
[[ "$(grep -c '<data type="appstream">' "$data/repomd.xml")" == 1 ]] || fail 'the catalogue is listed twice'
ok 'a second run gives the same catalogue'
rm "$work/web/store/disk.png"
if build; then fail 'a missing image has to stop the publication'; fi
ok 'an image that cannot be fetched stops the publication'
echo 'RPM repository checks passed'
