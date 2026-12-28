#!/usr/bin/env bash
# CLeanux installer — https://github.com/mimmocrazy/CLeanux
#
#   curl -fsSL https://github.com/mimmocrazy/CLeanux/releases/latest/download/install.sh | bash
#   … | bash -s -- --uninstall
#
# Debian, Ubuntu and Fedora get CLeanux's signed repository, every other distribution the AppImage
# with its menu entry. What comes from the repository is checked by APT and DNF, against its key;
# what comes from the release, against its SHA256SUMS before it is run or installed. It says what
# it will do before it asks for a password, and removing shows the exact list first.
set -euo pipefail

REPO="mimmocrazy/CLeanux"
# The CLEANUX_* addresses, key and destination exist for the tests.
RELEASE_URL="${CLEANUX_RELEASE_URL:-https://github.com/${REPO}/releases/latest/download}"
APT_URL="${CLEANUX_APT_URL:-https://mimmocrazy.github.io/cleanux-apt}"
RPM_URL="${APT_URL}/rpm"
# The key both repositories are signed with.
KEY_FINGERPRINT="${CLEANUX_KEY_FINGERPRINT:-1154BF18046AA3DA5A491F2388EE70E9C152E4A9}"
BIN_DIR="${CLEANUX_INSTALL_DEST_DIR:-${HOME:-/root}/.local/bin}"
DATA_DIR="${XDG_DATA_HOME:-${HOME:-/root}/.local/share}"

# The oldest C library the released binaries run on: they are built on Ubuntu 24.04.
MIN_GLIBC="2.39"

APPIMAGE="${BIN_DIR}/cleanux.AppImage"
COMMAND_LINK="${BIN_DIR}/cleanux"
MENU_ENTRY="${DATA_DIR}/applications/cleanux.desktop"
MENU_ICON="${DATA_DIR}/icons/hicolor/256x256/apps/cleanux.png"
APT_KEY="/usr/share/keyrings/cleanux-archive-keyring.asc"
APT_KEY_OLD="/usr/share/keyrings/cleanux-archive-keyring.gpg"
APT_SOURCE="/etc/apt/sources.list.d/cleanux.sources"
APT_SOURCE_OLD="/etc/apt/sources.list.d/cleanux.list"
RPM_KEY="/etc/pki/rpm-gpg/RPM-GPG-KEY-cleanux"
RPM_REPO="/etc/yum.repos.d/cleanux.repo"
# Seconds to wait for another program that is using APT, and between one try and the next.
APT_PATIENCE=180
APT_PAUSE=3
HELPER="/usr/libexec/cleanux/cleanux-helper"
DOC_DIR="/usr/share/doc/cleanux"
POLICY_DIR="/usr/share/polkit-1/actions"
POLICY="${POLICY_DIR}/org.cleanux.helper.policy"
# Silverblue, Bluefin, Bazzite and the like are one read-only image: the helper has another place.
IMAGE_MARKER="/run/ostree-booted"
HELPER_LOCAL="/usr/local/libexec/cleanux/cleanux-helper"
POLICY_LOCAL="/etc/polkit-1/actions/org.cleanux.helper.local.policy"

OS_RELEASE="/etc/os-release"

ASSUME_YES=""
WORK=""

if [[ -t 1 ]]; then
	BOLD=$'\033[1m' DIM=$'\033[2m' RESET=$'\033[0m'
else
	BOLD="" DIM="" RESET=""
fi

say() { printf '%s\n' "$*"; }
step() { printf '%s\n' "${BOLD}$*${RESET}"; }
die() {
	printf 'Error: %s\n' "$*" >&2
	exit 1
}

usage() {
	cat <<-EOF
		Installs, updates or removes CLeanux.

		  install.sh               install, or update to the latest release
		  install.sh --uninstall   show what would be removed, ask, then remove it
		  install.sh --yes         do not ask for confirmation
	EOF
}

# The script itself may be standard input (curl | bash), so the answer comes from the terminal.
confirm() {
	[[ -z "$ASSUME_YES" ]] || return 0
	local answer
	if ! { exec 3<>/dev/tty; } 2>/dev/null; then
		die "there is no terminal to ask for confirmation. Nothing was changed. Add --yes to go ahead without asking."
	fi
	printf '\n%s [y/N] ' "$1" >&3
	read -r answer <&3 || answer=""
	exec 3>&-
	[[ "$answer" == [yY] || "$answer" == [yY][eE][sS] ]] || die "stopped. Nothing was changed."
}

have() { command -v "$1" >/dev/null 2>&1; }

as_root() {
	if [[ $EUID -eq 0 ]]; then "$@"; else sudo "$@"; fi
}

need_root() {
	[[ $EUID -eq 0 ]] || have sudo || die "administrator access is needed and sudo is not installed. Run this as root. Nothing was changed."
}

fetch() { # url file
	local protocol="=https"
	# Plain HTTP is only ever this computer, in the tests.
	[[ "$1" != http://127.0.0.1:* ]] || protocol="=http"
	curl -fsSL --proto "$protocol" --proto-redir "$protocol" --retry 2 --connect-timeout 20 -o "$2" "$1"
}

check_system() {
	have curl || die "curl is needed. Install it and try again."
	local arch libc
	arch="$(uname -m)"
	[[ "$arch" == x86_64 ]] || die "CLeanux runs on x86_64 only; this computer is ${arch}."
	libc="$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{ print $2 }')" || true
	[[ -n "$libc" ]] || die "CLeanux needs glibc ${MIN_GLIBC} or newer; this system uses another C library."
	if [[ "$(printf '%s\n%s\n' "$MIN_GLIBC" "$libc" | sort -V | head -n1)" != "$MIN_GLIBC" ]]; then
		die "CLeanux needs glibc ${MIN_GLIBC} or newer (Ubuntu 24.04, Debian 13, Fedora 40 and later); this system has ${libc}."
	fi
}

# apt, rpm or appimage
detect_method() {
	local ID="" ID_LIKE=""
	if [[ -r "$OS_RELEASE" ]]; then
		# shellcheck disable=SC1090
		. "$OS_RELEASE"
	fi
	if [[ -e "$IMAGE_MARKER" ]]; then
		echo appimage # The system folders of an image-based system are read-only.
	elif [[ " $ID $ID_LIKE " =~ \ (debian|ubuntu)\  ]] && have apt-get; then
		echo apt
	elif [[ "$ID" == fedora || "$ID_LIKE" == fedora ]] && have dnf; then
		echo rpm
	else
		echo appimage
	fi
}

# --- Release downloads ----------------------------------------------------------------------

fetch_checksums() {
	fetch "${RELEASE_URL}/SHA256SUMS" "$WORK/SHA256SUMS" ||
		die "could not download the list of files of the latest release from ${RELEASE_URL}. Nothing was changed."
}

# The one file of the release whose name matches; the version is never written in this script.
asset_named() { # regular expression
	local names
	names="$(awk -v want="^$1\$" '$2 ~ want { print $2 }' "$WORK/SHA256SUMS")"
	[[ -n "$names" && "$names" != *$'\n'* ]] || die "the latest release does not list the file this system needs. Nothing was changed."
	printf '%s' "$names"
}

fetch_verified() { # name
	local name="$1" expected actual
	expected="$(awk -v name="$name" '$2 == name { print $1; exit }' "$WORK/SHA256SUMS")"
	[[ "$expected" =~ ^[0-9a-f]{64}$ ]] || die "no checksum for ${name} in the release. Nothing was changed."
	say "Downloading ${name}…"
	fetch "${RELEASE_URL}/${name}" "$WORK/$name" || die "could not download ${name}. Nothing was changed."
	actual="$(sha256sum "$WORK/$name" | awk '{ print $1 }')"
	if [[ "$actual" != "$expected" ]]; then
		rm -f "$WORK/$name"
		die "${name} does not match its checksum and was deleted. Nothing was changed."
	fi
}

# --- Install --------------------------------------------------------------------------------

# A desktop refreshes its own lists in the background, most of all just after it starts, and APT
# waits for nobody when it reads them. Its messages are asked in English, to recognise that one.
apt_was_busy() { grep -q 'Could not get lock' "$WORK/apt-said"; }
refresh_when_free() { # apt options
	local waited=0
	while ! as_root env LC_ALL=C apt-get update -qq "$@" 2>"$WORK/apt-said"; do
		if ! apt_was_busy || [[ $waited -ge $APT_PATIENCE ]]; then
			cat "$WORK/apt-said" >&2
			return 1
		fi
		[[ $waited -gt 0 ]] || say "Another program is using APT. Waiting for it to finish…"
		sleep "$APT_PAUSE"
		waited=$((waited + APT_PAUSE))
	done
	cat "$WORK/apt-said" >&2
}

fetch_key() {
	fetch "${APT_URL}/cleanux-archive-keyring.asc" "$WORK/key.asc" ||
		die "could not download the repository's key from ${APT_URL}. Nothing was changed."
	grep -q -- '-----BEGIN PGP PUBLIC KEY BLOCK-----' "$WORK/key.asc" ||
		die "the repository's key is not a key. Nothing was changed."
}

install_apt() {
	need_root
	step "CLeanux will be installed with APT"
	say "  From     ${APT_URL}"
	say "  Adds     ${APT_SOURCE}"
	say "           ${APT_KEY}"
	say "  Installs the package cleanux and the system libraries it needs"
	say "  Updates  arrive with the system's own updates"
	confirm "Install? It asks for your administrator password."

	fetch_key
	# The same file the package brings, so that installing it changes nothing here.
	cat >"$WORK/cleanux.sources" <<-EOF
		# CLeanux's own repository: its updates arrive with the system's.
		# Removing CLeanux removes this file.
		Types: deb
		URIs: ${APT_URL}
		Suites: stable
		Components: main
		Architectures: amd64
		Signed-By: ${APT_KEY}
	EOF

	local had_source=""
	[[ ! -e "$APT_SOURCE" ]] || had_source=1
	as_root install -D -m 0644 "$WORK/key.asc" "$APT_KEY"
	as_root install -D -m 0644 "$WORK/cleanux.sources" "$APT_SOURCE"
	# Only this repository first: if it is refused, it must not stay behind and break apt.
	if ! refresh_when_free -o APT::Update::Error-Mode=any -o APT::Get::List-Cleanup=0 \
		-o Dir::Etc::sourcelist="$APT_SOURCE" -o Dir::Etc::sourceparts=-; then
		local reason="APT refused the CLeanux repository."
		! apt_was_busy || reason="another program kept APT busy. Try again when it has finished."
		[[ -z "$had_source" ]] || die "$reason Nothing was installed."
		as_root rm -f "$APT_SOURCE" "$APT_KEY"
		die "$reason The repository was removed again and nothing was installed."
	fi
	as_root rm -f "$APT_SOURCE_OLD" "$APT_KEY_OLD"
	refresh_when_free || say "Some other repository of this system could not be refreshed; going on."
	as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y cleanux -o DPkg::Lock::Timeout="$APT_PATIENCE"
}

# The name under which RPM remembers the key once DNF has accepted it: RPM 6 uses the whole
# fingerprint, older ones its last eight digits.
accepted_rpm_key() {
	local version name
	while read -r version name; do
		if [[ ${#version} -ge 8 && "${KEY_FINGERPRINT,,}" == *"${version,,}" ]]; then printf '%s' "$name"; fi
	done < <(rpm -q gpg-pubkey --qf '%{VERSION} %{NAME}-%{VERSION}-%{RELEASE}\n' 2>/dev/null)
}

install_rpm() {
	need_root
	step "CLeanux will be installed with DNF"
	say "  From     ${RPM_URL}"
	say "  Adds     ${RPM_REPO}"
	say "           ${RPM_KEY}, which DNF will trust for CLeanux"
	say "  Installs the package cleanux and the system libraries it needs"
	say "  Updates  arrive with the system's own updates"
	confirm "Install? It asks for your administrator password."

	fetch_key
	# The same file the package brings, so that installing it changes nothing here.
	cat >"$WORK/cleanux.repo" <<-EOF
		# CLeanux's own repository: its updates arrive with the system's.
		# Removing CLeanux removes this file.
		[cleanux]
		name=CLeanux
		baseurl=${RPM_URL}/\$basearch
		enabled=1
		gpgcheck=1
		repo_gpgcheck=0
		gpgkey=file://${RPM_KEY}
		skip_if_unavailable=1
	EOF

	local had_repo="" had_key verb=install
	# DNF does not update what it is asked to install and finds installed already.
	if have rpm && rpm -q cleanux >/dev/null 2>&1; then verb=upgrade; fi
	[[ ! -e "$RPM_REPO" ]] || had_repo=1
	had_key="$(accepted_rpm_key)"
	as_root install -D -m 0644 "$WORK/key.asc" "$RPM_KEY"
	as_root install -D -m 0644 "$WORK/cleanux.repo" "$RPM_REPO"
	# Asked on its own first, so that an address that does not answer is not passed over.
	if ! as_root dnf -q --repo=cleanux --setopt=cleanux.skip_if_unavailable=0 --refresh makecache ||
		! as_root dnf "$verb" -y cleanux; then
		[[ -z "$had_repo" ]] || die "DNF could not install CLeanux from its repository. Nothing was installed."
		as_root rm -f "$RPM_REPO" "$RPM_KEY"
		if [[ -z "$had_key" ]]; then forget_rpm_key; fi
		die "DNF could not install CLeanux from its repository. The repository was removed again and nothing was installed."
	fi
}

forget_rpm_key() {
	local name
	name="$(accepted_rpm_key)"
	[[ -z "$name" ]] || as_root rpm -e --allmatches "$name"
}

install_appimage() {
	[[ $EUID -ne 0 ]] || die "run this without sudo: the app is installed for your user. It asks for the password by itself when it needs it."
	fetch_checksums
	local name with_helper="" helper="$HELPER" policy="$POLICY" policy_file=org.cleanux.helper.policy
	name="$(asset_named 'CLeanux_[0-9][0-9A-Za-z.]*_amd64[.]AppImage')"
	if [[ -e "$IMAGE_MARKER" ]]; then
		helper="$HELPER_LOCAL" policy="$POLICY_LOCAL" policy_file=org.cleanux.helper.local.policy
	fi
	if have sudo && [[ -e "$IMAGE_MARKER" || -d "$POLICY_DIR" ]]; then with_helper=1; fi

	step "CLeanux will be installed for your user"
	say "  From     ${RELEASE_URL}/${name}"
	say "  Adds     ${APPIMAGE}"
	say "           ${COMMAND_LINK}"
	say "           ${MENU_ENTRY}"
	say "           ${MENU_ICON}"
	if [[ -n "$with_helper" ]]; then
		say "  For cleaning system files and installing updates, with your administrator password:"
		say "           ${helper}"
		say "           ${policy}"
	else
		say "  ${DIM}System cleaning and updates stay off: this system has no place for the administrator helper.${RESET}"
	fi
	say "  Updates  run this command again"
	confirm "Install?"

	fetch_verified "$name"
	if [[ -n "$with_helper" ]]; then
		fetch_verified cleanux-helper
		fetch_verified install-helper.sh
		fetch_verified "$policy_file"
	fi

	chmod 755 "$WORK/$name"
	(cd "$WORK" && "./$name" --appimage-extract 'usr/share/icons/hicolor/*/apps/cleanux.png' >/dev/null 2>&1) || true
	local icon="" size
	for size in 256x256 128x128@2 256x256@2 512x512 128x128; do
		icon="$WORK/squashfs-root/usr/share/icons/hicolor/${size}/apps/cleanux.png"
		[[ ! -f "$icon" ]] || break
	done

	mkdir -p "$BIN_DIR" "$(dirname "$MENU_ENTRY")"
	# Copied beside the old one and renamed over it, so a running copy is not cut short.
	install -m 0755 "$WORK/$name" "${APPIMAGE}.new"
	mv -f "${APPIMAGE}.new" "$APPIMAGE"
	ln -sfn "$APPIMAGE" "$COMMAND_LINK"
	[[ ! -f "$icon" ]] || install -D -m 0644 "$icon" "$MENU_ICON"
	cat >"$MENU_ENTRY" <<-EOF
		[Desktop Entry]
		Type=Application
		Name=CLeanux
		Comment=See what fills your disk, and choose what to free
		Exec="${APPIMAGE}"
		Icon=cleanux
		Terminal=false
		Categories=System;Monitor;
		Keywords=cleaner;clean;cleanup;disk;space;storage;cache;uninstall;updates;process;memory;monitor;ports;docker;
		StartupWMClass=cleanux
	EOF

	if [[ -n "$with_helper" ]]; then
		say "The next step installs the administrator helper."
		if ! sudo bash "$WORK/install-helper.sh" "$WORK/cleanux-helper"; then
			say "The helper was not installed. The app works; cleaning system files and installing updates will not, until you run this command again."
		fi
	fi
	if ! have fusermount3 && ! have fusermount; then
		say "AppImages need FUSE and it was not found: install your distribution's fuse3 package."
	fi
	if [[ ":$PATH:" != *":${BIN_DIR}:"* ]]; then
		say "${DIM}${BIN_DIR} is not in your PATH: open CLeanux from the applications menu.${RESET}"
	fi
}

# --- Remove ---------------------------------------------------------------------------------

uninstall() {
	local packages=() system=() user=() name path rpm_key=""
	if have dpkg-query; then
		for name in cleanux c-leanux; do
			[[ "$(dpkg-query -W -f='${db:Status-Status}' "$name" 2>/dev/null)" != installed ]] || packages+=("$name")
		done
	fi
	if have rpm && name="$(rpm -qf --qf '%{NAME}' /usr/bin/cleanux 2>/dev/null)"; then packages+=("$name"); fi
	for path in "$APT_SOURCE" "$APT_SOURCE_OLD" "$APT_KEY" "$APT_KEY_OLD" "$RPM_REPO" "$RPM_KEY"; do
		[[ ! -e "$path" ]] || system+=("$path")
	done
	if [[ ${#packages[@]} -eq 0 ]]; then # Otherwise they belong to the package, which takes them away.
		for path in "$HELPER" "$POLICY"; do
			[[ ! -e "$path" ]] || system+=("$path")
		done
	fi
	for path in "$HELPER_LOCAL" "$POLICY_LOCAL"; do # Never part of a package.
		[[ ! -e "$path" ]] || system+=("$path")
	done
	for path in "$APPIMAGE" "$MENU_ENTRY" "$MENU_ICON"; do
		[[ ! -e "$path" ]] || user+=("$path")
	done
	# Only our own link: another program may be called cleanux.
	if [[ -L "$COMMAND_LINK" && "$(readlink "$COMMAND_LINK")" == "$APPIMAGE" ]]; then user+=("$COMMAND_LINK"); fi

	if have rpm; then rpm_key="$(accepted_rpm_key)"; fi

	if [[ -z "$rpm_key" && $((${#packages[@]} + ${#system[@]} + ${#user[@]})) -eq 0 ]]; then
		say "CLeanux is not installed. Nothing to remove."
		return 0
	fi
	if [[ -n "$rpm_key" || $((${#packages[@]} + ${#system[@]})) -gt 0 ]]; then need_root; fi

	step "This will be removed"
	for name in "${packages[@]}"; do say "  package ${name}"; done
	for path in "${system[@]}" "${user[@]}"; do say "  ${path}"; done
	[[ -z "$rpm_key" ]] || say "  the key of CLeanux's repository, from the ones DNF trusts"
	say "Your settings and everything else stay."
	confirm "Remove?"

	if [[ ${#packages[@]} -gt 0 ]]; then
		if have dpkg-query && have apt-get; then
			as_root env DEBIAN_FRONTEND=noninteractive apt-get remove -y "${packages[@]}"
		else
			as_root dnf remove -y --noautoremove "${packages[@]}"
		fi
	fi
	if [[ ${#system[@]} -gt 0 ]]; then
		as_root rm -f -- "${system[@]}"
	fi
	[[ -z "$rpm_key" ]] || forget_rpm_key
	# The RPM of 1.1.1 and older leaves its folders behind, empty.
	for path in "${HELPER%/*}" "${HELPER_LOCAL%/*}"; do
		if [[ $((${#packages[@]} + ${#system[@]})) -gt 0 && -d "$path" ]]; then as_root rmdir --ignore-fail-on-non-empty "$path"; fi
	done
	if [[ ${#packages[@]} -gt 0 && -d "$DOC_DIR" ]]; then as_root rmdir --ignore-fail-on-non-empty "$DOC_DIR"; fi
	[[ ${#user[@]} -eq 0 ]] || rm -f -- "${user[@]}"
	step "CLeanux was removed."
}

main() {
	local action=install
	while [[ $# -gt 0 ]]; do
		case "$1" in
		--uninstall) action=uninstall ;;
		--yes | -y) ASSUME_YES=1 ;;
		--help | -h)
			usage
			return 0
			;;
		*)
			usage >&2
			die "unknown option $1"
			;;
		esac
		shift
	done
	if [[ "$action" == uninstall ]]; then
		uninstall
		return 0
	fi

	check_system
	WORK="$(mktemp -d)"
	trap 'rm -rf -- "$WORK"' EXIT
	"install_$(detect_method)"
	step "CLeanux is installed. Open it from the applications menu."
}

# Run unless sourced, which is how the tests reach the functions. Comparing BASH_SOURCE with $0
# would not do: both differ when the script arrives on stdin, so `curl … | bash` did nothing.
if ! (return 0 2>/dev/null); then
	main "$@"
fi
