#!/usr/bin/env bash
# Regenerates a Debian/apt repository's index (Packages/Release/InRelease) from every .deb
# already sitting in its pool/ directory, then signs it. Used by:
#   - .github/workflows/release.yml, against the real mimmocrazy/cleanux-apt checkout, with the
#     real APT_SIGNING_KEY imported into a throwaway GNUPGHOME first.
#   - tests/phase-44/build-apt-repo.test.sh, against a temp repo root and an ephemeral key.
#
# Deliberately regenerates the WHOLE index from the WHOLE pool every run rather than updating
# it incrementally — simpler, self-healing, and correct for a single-package repo where the
# pool only ever grows by one file per release.
set -euo pipefail

usage() {
	echo "usage: $0 <repo-root> <codename> <gpg-keyid>" >&2
	echo "  repo-root  path to the apt repo checkout (must already contain a populated pool/)" >&2
	echo "  codename   e.g. stable" >&2
	echo "  gpg-keyid  key ID/fingerprint to sign with (must be in the caller's GNUPGHOME)" >&2
	exit 1
}

[ $# -eq 3 ] || usage

REPO_ROOT="$1"
CODENAME="$2"
GPG_KEYID="$3"

[ -d "$REPO_ROOT" ] || {
	echo "error: repo root '$REPO_ROOT' does not exist" >&2
	exit 1
}

cd "$REPO_ROOT"

POOL_DIR="pool/main/c/cleanux"
DIST_DIR="dists/$CODENAME"
BINARY_DIR="$DIST_DIR/main/binary-amd64"

[ -d "$POOL_DIR" ] && find "$POOL_DIR" -maxdepth 1 -name '*.deb' -print -quit | grep -q . || {
	echo "error: no .deb files found under $POOL_DIR — refusing to publish an empty repo" >&2
	exit 1
}

mkdir -p "$BINARY_DIR"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# --- Packages index -----------------------------------------------------------------------
# dpkg-scanpackages walks the whole pool and emits control-stanza-shaped entries with a
# Filename/Size/hashes block appended — the second argument (an "override" file) is optional;
# /dev/null means "no per-package Section/Priority overrides", which is fine for one package.
dpkg-scanpackages "$POOL_DIR" /dev/null >"$BINARY_DIR/Packages" 2>/dev/null
gzip -9 -k -f "$BINARY_DIR/Packages"

# --- Store catalogue (DEP-11) ----------------------------------------------------------------
# What GNOME Software and KDE Discover read before the package is installed: name, description,
# logo and screenshots. All of it comes from the card inside the newest package, the one the
# index above lists. The images named by the card are fetched, scaled and kept in media/, which
# GitHub Pages serves; older ones stay, for a computer that has not refreshed its lists yet.
CARD="usr/share/metainfo/org.cleanux.app.metainfo.xml"
MEDIA_URL="https://mimmocrazy.github.io/cleanux-apt/media"
CATALOGUE_DIR="$DIST_DIR/main/dep11"
DEB="$(awk '/^Filename: / {print $2; exit}' "$BINARY_DIR/Packages")"
PACKAGE="$(dpkg-deb -f "$DEB" Package)"

rm -rf "$CATALOGUE_DIR"
dpkg-deb -x "$DEB" "$WORK/package"
if [ -f "$WORK/package/$CARD" ]; then
	mkdir -p "$CATALOGUE_DIR" media
	appstreamcli compose --origin="cleanux-$CODENAME-main" --print-report=full \
		--result-root="$WORK/result" --data-dir="$WORK/data" --hints-dir="$WORK/hints" \
		--icons-dir="$WORK/icons" --media-dir=media --media-baseurl="$MEDIA_URL" \
		"$WORK/package" || {
		echo "error: the store card in $DEB could not be read" >&2
		exit 1
	}
	gunzip "$WORK/data/cleanux-$CODENAME-main.xml.gz"
	catalogue="$WORK/data/cleanux-$CODENAME-main.xml"

	# An image that cannot be fetched is only a warning to the tool above.
	listed="$(grep -c '<screenshot[ >]' "$WORK/package/$CARD" || true)"
	kept="$(grep -c '<screenshot[ >]' "$catalogue" || true)"
	[ "$listed" -eq "$kept" ] || {
		echo "error: the store card lists $listed images, the catalogue has $kept" >&2
		exit 1
	}

	# The tool does not know which package the files came from, and the store cannot install
	# an app without it.
	sed -i "s#^\( *\)<id>org\.cleanux\.app</id>\$#&\n\1<pkgname>$PACKAGE</pkgname>#" "$catalogue"
	appstreamcli convert "$catalogue" "$CATALOGUE_DIR/Components-amd64.yml"
	# The conversion drops the origin, and without it the logos are not unpacked on the user's
	# computer. The store also puts the media address in front of every image, so what is listed
	# has to be the rest of the address only.
	sed -i -e "s#^MediaBaseUrl: .*#Origin: cleanux-$CODENAME-main\n&#" \
		-e "s#^\( *\(- \)\{0,1\}url: \)$MEDIA_URL/#\1#" -e 's#^\( *\(- \)\{0,1\}url: \)/#\1#' \
		"$CATALOGUE_DIR/Components-amd64.yml"
	grep -qx "Package: $PACKAGE" "$CATALOGUE_DIR/Components-amd64.yml" || {
		echo "error: the catalogue does not name the package" >&2
		exit 1
	}
	for size in "$WORK"/icons/*/; do
		tar -C "$size" --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 \
			-cf "$CATALOGUE_DIR/icons-$(basename "$size").tar" .
	done
	gzip -9 -n -k -f "$CATALOGUE_DIR"/*
else
	echo "note: $DEB has no store card, so the repository has no catalogue" >&2
fi

# --- Release ------------------------------------------------------------------------------
RELEASE_FILE="$DIST_DIR/Release"

if command -v apt-ftparchive >/dev/null 2>&1; then
	# The one-call path: apt-ftparchive walks $DIST_DIR itself and hashes every file it finds
	# there (Packages, the store catalogue) into the Release stanza it prints.
	FTPARCHIVE_CONF="$WORK/ftparchive.conf"
	cat >"$FTPARCHIVE_CONF" <<-EOF
		APT::FTPArchive::Release::Origin "CLeanux";
		APT::FTPArchive::Release::Label "CLeanux";
		APT::FTPArchive::Release::Suite "$CODENAME";
		APT::FTPArchive::Release::Codename "$CODENAME";
		APT::FTPArchive::Release::Architectures "amd64";
		APT::FTPArchive::Release::Components "main";
		APT::FTPArchive::Release::Description "CLeanux apt repository";
	EOF
	apt-ftparchive -c "$FTPARCHIVE_CONF" release "$DIST_DIR" >"$RELEASE_FILE"
else
	# Manual fallback for a machine without apt-utils installed (apt-ftparchive isn't part of
	# the base apt package) — hand-rolls the same fields apt actually reads: the three hash
	# blocks, each line "<hash> <size> <path-relative-to-$DIST_DIR>".
	{
		echo "Origin: CLeanux"
		echo "Label: CLeanux"
		echo "Suite: $CODENAME"
		echo "Codename: $CODENAME"
		echo "Architectures: amd64"
		echo "Components: main"
		echo "Description: CLeanux apt repository"
		echo "Date: $(date -Ru)"
		for algo_name in MD5Sum SHA1 SHA256; do
			echo "$algo_name:"
			find "$DIST_DIR/main" -type f | sort | while read -r f; do
				relpath="${f#"$DIST_DIR"/}"
				size=$(stat -c%s "$f")
				case "$algo_name" in
				MD5Sum) hash=$(md5sum "$f" | cut -d' ' -f1) ;;
				SHA1) hash=$(sha1sum "$f" | cut -d' ' -f1) ;;
				SHA256) hash=$(sha256sum "$f" | cut -d' ' -f1) ;;
				esac
				printf ' %s %16d %s\n' "$hash" "$size" "$relpath"
			done
		done
	} >"$RELEASE_FILE"
fi

# --- Signing --------------------------------------------------------------------------------
# Both forms shipped, matching every real apt client's expectations: modern apt reads
# InRelease (the clearsigned combination); anything older falls back to Release + Release.gpg.
gpg --batch --yes --local-user "$GPG_KEYID" --clearsign -o "$DIST_DIR/InRelease" "$RELEASE_FILE"
gpg --batch --yes --local-user "$GPG_KEYID" --armor --detach-sign -o "$DIST_DIR/Release.gpg" "$RELEASE_FILE"

# The current public key, re-exported every run (it's "the key that signs this repo today",
# not a versioned artifact) so a fresh visitor can `curl | gpg --dearmor` it into trust.
gpg --batch --yes --armor --export "$GPG_KEYID" >cleanux-archive-keyring.asc

echo "apt repo regenerated: $DIST_DIR (codename=$CODENAME, signed by $GPG_KEYID)"
