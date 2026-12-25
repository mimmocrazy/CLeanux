#!/usr/bin/env bash
# Phase 68: the APT repository's store catalogue, made from the card inside the newest package.
# Everything happens in a temporary directory, with a key made for this run, fixture packages and
# a web server on this computer in place of GitHub.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"

# The catalogue tool is a package of its own. Where it is missing, use the system that publishes.
if ! appstreamcli compose --help >/dev/null 2>&1; then
	image="$(docker build -q - <<-'IMAGE'
		FROM ubuntu:24.04
		RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
			appstream appstream-compose apt-utils dpkg-dev gnupg python3
	IMAGE
	)"
	exec docker run --rm -v "$repo:/repo:ro" "$image" \
		bash /repo/tests/phase-68/store-catalogue.test.sh
fi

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
gpg --batch --quiet --passphrase '' --quick-gen-key 'Phase 68 <phase68@example.invalid>' rsa2048
key="$(gpg --batch --list-secret-keys --with-colons | awk -F: '/^fpr/ {print $10; exit}')"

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

pool="$work/apt/pool/main/c/cleanux"
mkdir -p "$pool"
# package VERSION [with-card]
package() {
	local root="$work/package-$1" size
	mkdir -p "$root"/{DEBIAN,usr/bin,usr/share/applications,usr/share/metainfo}
	printf '#!/bin/sh\n' >"$root/usr/bin/cleanux"
	chmod 755 "$root/usr/bin/cleanux"
	cat >"$root/DEBIAN/control" <<-CONTROL
		Package: cleanux
		Version: $1
		Architecture: amd64
		Maintainer: Phase 68 <phase68@example.invalid>
		Description: Fixture for the store catalogue
	CONTROL
	sed 's/{{{comment}}}/A fixture/; s/{{{exec}}}/cleanux/; s/{{{icon}}}/cleanux/' \
		"$repo/packaging/linux/cleanux.desktop.hbs" >"$root/usr/share/applications/CLeanux.desktop"
	for size in 48 64 128; do
		install -Dm644 "$repo/src-tauri/icons/${size}x$size.png" \
			"$root/usr/share/icons/hicolor/${size}x$size/apps/cleanux.png"
	done
	if [[ "${2:-}" == with-card ]]; then
		sed "s#https://raw.githubusercontent.com/mimmocrazy/CLeanux/main/assets#$site#" \
			"$repo/packaging/linux/org.cleanux.app.metainfo.xml" \
			>"$root/usr/share/metainfo/org.cleanux.app.metainfo.xml"
	fi
	dpkg-deb --build --root-owner-group "$root" "$pool/cleanux_$1_amd64.deb" >/dev/null
}
build() { "$repo/scripts/build-apt-repo.sh" "$work/apt" stable "$key" >"$work/log" 2>&1; }
dist="$work/apt/dists/stable"
dep11="$dist/main/dep11"
yml="$dep11/Components-amd64.yml"

package 9.9.8
build || fail 'a repository whose package has no card is still published'
[[ ! -e "$dep11" ]] || fail 'a catalogue without a card'
ok 'a package without a card gives a repository without a catalogue'

package 9.9.9 with-card
package 9.9.10 with-card
build || fail 'the repository is not built'
grep -qx 'ID: org.cleanux.app' "$yml" || fail 'the app is not in the catalogue'
[[ "$(grep -c '^ID: ' "$yml")" == 1 && "$(grep -c '^Package: cleanux$' "$yml")" == 1 ]] ||
	fail 'the catalogue has to list one app, with its package'
grep -q '^  C: CLeanux$' "$yml" || fail 'the name is missing'
grep -q '^ProjectLicense: Apache-2.0$' "$yml" || fail 'the licence is missing'
grep -q '^- docker$\|^  - docker$' "$yml" || fail 'the search words are missing'
ok 'the catalogue has the app, its package, name, licence and search words'

url='https://mimmocrazy.github.io/cleanux-apt/media'
grep -qx "MediaBaseUrl: $url" "$yml" || fail 'the address of the images is wrong'
grep -qx 'Origin: cleanux-stable-main' "$yml" || fail 'without an origin the logos are not unpacked'
if grep -E '^ *(- )?url: ' "$yml" | grep -vqE 'url: org/cleanux/app/'; then
	fail 'an image address is not relative to the address of the images'
fi
images=0
while read -r path; do
	[[ -s "$work/apt/media/$path" ]] || fail "listed but not published: $path"
	images=$((images + 1))
done < <(grep -oE 'org/cleanux/app/[^ ]+\.png' "$yml")
[[ "$images" -ge 25 ]] || fail "only $images images listed"
[[ "$(grep -c 'source-image' "$yml")" == 5 ]] || fail 'not five screenshots'
ok "every image it lists is published ($images)"

for size in 48x48 64x64 128x128; do
	tar -tf "$dep11/icons-$size.tar.gz" | grep -qx './org.cleanux.app.png' || fail "no $size logo"
done
ok 'the logo is there in every size'

gpg --batch --verify "$dist/InRelease" 2>/dev/null || fail 'the signature is wrong'
for file in "$dep11"/*; do
	name="main/dep11/${file##*/}"
	awk '/^SHA256:/ {on=1; next} /^[^ ]/ {on=0} on {print $1, $3}' "$dist/Release" |
		grep -qxF "$(sha256sum "$file" | cut -d' ' -f1) $name" || fail "$name is not signed for"
done
ok 'the signed list covers the catalogue'

# Both are asked for by name: a desktop wants the catalogue, but a server image, such as the one
# GitHub runs this on, can have it switched off.
apt="$work/client"
mkdir -p "$apt"/{lists/partial,cache/archives/partial,etc}
touch "$apt/status"
echo "deb [signed-by=$work/apt/cleanux-archive-keyring.asc arch=amd64] file://$work/apt stable main" >"$apt/sources.list"
apt-get -o "Dir::Etc::sourcelist=$apt/sources.list" -o "Dir::Etc::sourceparts=$apt/etc" \
	-o "Dir::State::lists=$apt/lists" -o "Dir::State::status=$apt/status" \
	-o "Dir::Cache=$apt/cache" -o APT::Sandbox::User= -o APT::Architecture=amd64 \
	-o APT::Update::Post-Invoke-Success::=true \
	-o Acquire::IndexTargets::deb::DEP-11::DefaultEnabled=true \
	-o Acquire::IndexTargets::deb::DEP-11-icons::DefaultEnabled=true \
	update >"$work/log" 2>&1 || fail 'apt refuses the repository'
if grep -q '^[WE]:' "$work/log"; then fail 'apt complains about the repository'; fi
grep -q 'main amd64 Components' "$work/log" || fail 'apt does not ask for the catalogue'
ok 'apt trusts it and downloads the catalogue'

before="$(sha256sum "$yml" "$dep11"/*.gz)"
build || fail 'the second run failed'
[[ "$(sha256sum "$yml" "$dep11"/*.gz)" == "$before" ]] || fail 'a second run gives another catalogue'
ok 'a second run gives the same catalogue'

rm "$work/web/store/disk.png"
if build; then fail 'a missing image has to stop the publication'; fi
ok 'an image that cannot be fetched stops the publication'
echo 'Store catalogue checks passed'
