#!/usr/bin/env bash
# Phase 76 — the Homebrew cask, installed, reinstalled and removed by the real brew in a
# container: what it puts where, who owns it, and that nothing of it stays.
#
# Usage: smoke-test-cask.sh <folder with the release files> <version>
# BREW_IMAGE: an image with brew ready to use (default ghcr.io/homebrew/brew:latest).
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

if [[ "${1:-}" != --inside ]]; then
	release="$(cd "$1" && pwd)" version="$2"
	work="$(mktemp -d)"
	trap 'rm -rf -- "$work"' EXIT
	chmod 0755 "$work"
	digest="$(sha256sum "$release/CLeanux_${version}_x86_64.tar.gz")"
	"$repo/scripts/homebrew-cask.sh" "$version" "${digest%% *}" >"$work/cleanux.rb"
	docker run --rm -v "$work:/tap:ro" -v "$release:/rel:ro" \
		-v "$repo/tests/phase-76/smoke-test-cask.sh:/test.sh:ro" \
		"${BREW_IMAGE:-ghcr.io/homebrew/brew:latest}" bash /test.sh --inside "$version"
	exit
fi

version="$2"
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_ANALYTICS=1 HOMEBREW_NO_ENV_HINTS=1
check() {
	if eval "$2"; then echo "ok: $1"; else
		echo "FAIL: $1" >&2
		exit 1
	fi
}
cask=mimmocrazy/tap/cleanux
tap="$(brew --repository)/Library/Taps/mimmocrazy/homebrew-tap"
helper=/usr/local/libexec/cleanux/cleanux-helper
policy=/etc/polkit-1/actions/org.cleanux.helper.local.policy
mkdir -p "$tap/Casks"
cp /tap/cleanux.rb "$tap/Casks/"
git -C "$tap" init -q
git -C "$tap" add .
git -C "$tap" -c user.name=qa -c user.email=qa@localhost commit -qm qa

check "brew's own style rules" 'brew style --cask "$cask"'
check "nothing brew is about to stop accepting" '! brew info --cask "$cask" 2>&1 | grep -i deprecated'
# The release is not published yet: the same file, from this computer.
sed -i -e "s|^  url .*|  url \"file:///rel/CLeanux_${version}_x86_64.tar.gz\"|" "$tap/Casks/cleanux.rb"

installed() {
	check "$1: the app is where brew keeps AppImages" '[[ -x ~/Applications/CLeanux.AppImage ]]'
	check "$1: it is in the applications menu" 'grep -q "^Exec=.*CLeanux.AppImage" ~/.local/share/applications/CLeanux.desktop'
	check "$1: only root can write the helper" '[[ "$(stat -c "%U:%G %a" "$helper")" == "root:root 755" ]]'
	check "$1: only root can write its folder" '[[ "$(stat -c "%U:%G %a" "${helper%/*}")" == "root:root 755" ]]'
	check "$1: only root can write the policy" '[[ "$(stat -c "%U:%G %a" "$policy")" == "root:root 644" ]]'
	check "$1: the policy names that helper" 'grep -qF ">$helper<" "$policy"'
	check "$1: nothing where the packages put theirs" '[[ ! -e /usr/libexec/cleanux && ! -e /usr/share/polkit-1/actions/org.cleanux.helper.policy ]]'
}
brew install --cask "$cask"
installed "after the install"
brew reinstall --cask "$cask"
installed "after a reinstall"
brew uninstall --cask cleanux
left="$(find ~/Applications ~/.local "$(brew --prefix)/Caskroom" /usr/local /etc /usr/libexec -iname '*cleanux*' 2>/dev/null || true)"
check "after the removal nothing is left ${left:-}" '[[ -z "$left" ]]'
