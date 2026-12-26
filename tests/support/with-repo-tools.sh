#!/usr/bin/env bash
# Runs a command that needs the tools the package repositories are published with. Where this
# computer lacks them, the command runs in the system that publishes, Ubuntu 24.04, as this user,
# with the repository and the folder in $SHARE (if any) at the same paths.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
here=1
for tool in rpmsign rpmbuild rpm2cpio cpio createrepo_c modifyrepo_c gpg; do
	command -v "$tool" >/dev/null || here=""
done
appstreamcli compose --help >/dev/null 2>&1 || here=""
[[ -z "$here" ]] || exec "$@"
image="$(docker build -q - <<'IMAGE'
FROM ubuntu:24.04
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq rpm createrepo-c gnupg appstream appstream-compose apt-utils dpkg-dev python3
RUN command -v cpio || apt-get install -y -qq cpio
IMAGE
)"
share=()
[[ -z "${SHARE:-}" ]] || share=(-v "$SHARE:$SHARE")
exec docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e "GNUPGHOME=${GNUPGHOME:-}" \
	-v "$repo:$repo:ro" "${share[@]}" "$image" "$@"
