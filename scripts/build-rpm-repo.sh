#!/usr/bin/env bash
# Regenerates the Fedora repository in rpm/x86_64/ from every .rpm already there: the index, the
# store catalogue and the signature. The RPM counterpart of build-apt-repo.sh, used by
# publish-apt.yml on the real repository and by tests/phase-69/ on a temporary one.
#
# The packages arrive signed (scripts/sign-rpm.sh): DNF checks each of them against the key the
# package itself brings. One without that signature is refused here, before anybody downloads it.
set -euo pipefail

[ $# -eq 2 ] || {
	echo "usage: $0 <repo-root> <gpg-keyid>" >&2
	echo "  repo-root  the repository checkout, with packages in rpm/x86_64/" >&2
	echo "  gpg-keyid  the key to sign with (must be in the caller's GNUPGHOME)" >&2
	exit 1
}
ROOT="$(cd "$1" && pwd)"
KEYID="$2"
REPO="$ROOT/rpm/x86_64"
CARD="usr/share/metainfo/org.cleanux.app.metainfo.xml"
MEDIA_URL="https://mimmocrazy.github.io/cleanux-apt/media"
# DNF knows the repository by this name, and the store looks for the logos under it.
ORIGIN="cleanux"

shopt -s nullglob
packages=("$REPO"/*.rpm)
[ ${#packages[@]} -gt 0 ] || {
	echo "error: no .rpm files in $REPO: refusing to publish an empty repository" >&2
	exit 1
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# --- Only packages signed with this key -----------------------------------------------------------
gpg --batch --armor --export "$KEYID" >"$WORK/key.asc"
"$(dirname "${BASH_SOURCE[0]}")/check-rpm-signature.sh" "$WORK/key.asc" "${packages[@]}"

# --- Index ----------------------------------------------------------------------------------------
rm -rf "$REPO/repodata"
createrepo_c --quiet --no-database --simple-md-filenames "$REPO"

# --- Store catalogue ------------------------------------------------------------------------------
# What GNOME Software and KDE Discover read before the package is installed. It comes from the card
# inside the newest package; the images it names are kept in media/, beside those of the APT one.
newest="$(for package in "${packages[@]}"; do
	printf '%s %s\n' "$(rpm -qp --nosignature --qf '%{VERSION}-%{RELEASE}' "$package")" "$package"
done | sort -V | tail -n1 | cut -d' ' -f2-)"
name="$(rpm -qp --nosignature --qf '%{NAME}' "$newest")"
mkdir "$WORK/package"
# rpm2cpio 4.18 ends in error on Tauri's packages, which do not record the size of their archive.
# One that is cut short is still caught, by cpio.
(cd "$WORK/package" && { rpm2cpio "$newest" || true; } | cpio -idm --quiet --no-absolute-filenames)
if [ -f "$WORK/package/$CARD" ]; then
	mkdir -p "$ROOT/media"
	appstreamcli compose --origin="$ORIGIN" --print-report=full \
		--result-root="$WORK/result" --data-dir="$WORK/data" --hints-dir="$WORK/hints" \
		--icons-dir="$WORK/icons" --media-dir="$ROOT/media" --media-baseurl="$MEDIA_URL" \
		"$WORK/package" || {
		echo "error: the store card in $newest could not be read" >&2
		exit 1
	}
	gunzip "$WORK/data/$ORIGIN.xml.gz"
	catalogue="$WORK/data/$ORIGIN.xml"

	# An image that cannot be fetched is only a warning to the tool above.
	listed="$(grep -c '<screenshot[ >]' "$WORK/package/$CARD" || true)"
	kept="$(grep -c '<screenshot[ >]' "$catalogue" || true)"
	[ "$listed" -eq "$kept" ] || {
		echo "error: the store card lists $listed images, the catalogue has $kept" >&2
		exit 1
	}

	# The tool does not know which package the files came from, and the store cannot install an app
	# without it.
	sed -i "s#^\( *\)<id>org\.cleanux\.app</id>\$#&\n\1<pkgname>$name</pkgname>#" "$catalogue"
	grep -q "<pkgname>$name</pkgname>" "$catalogue" || {
		echo "error: the catalogue does not name the package" >&2
		exit 1
	}
	# The logos are looked for under the origin. The images get their whole address, which every
	# version of the store reads; the shorter form needs a newer one.
	sed -i -e "s#^<components .*>#<components version=\"1.0\" origin=\"$ORIGIN\">#" \
		-e "s#^\( *<\(icon type=\"remote\"\|image\) [^>]*>\)\(org/cleanux/app/\)#\1$MEDIA_URL/\3#" "$catalogue"
	appstreamcli validate --no-net "$catalogue" >&2
	cp "$catalogue" "$WORK/appstream.xml"
	tar -C "$WORK/icons" --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 \
		-cf "$WORK/appstream-icons.tar" .
	for file in appstream.xml appstream-icons.tar; do
		modifyrepo_c --compress --compress-type=gz --simple-md-filenames "$WORK/$file" "$REPO/repodata" >/dev/null
	done
else
	echo "note: $newest has no store card, so the repository has no catalogue" >&2
fi

# --- Signature ------------------------------------------------------------------------------------
gpg --batch --yes --local-user "$KEYID" --armor --detach-sign \
	-o "$REPO/repodata/repomd.xml.asc" "$REPO/repodata/repomd.xml"

echo "rpm repository regenerated: $REPO (signed by $KEYID)"
