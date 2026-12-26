#!/usr/bin/env bash
# Only for disposable Docker guests. Never install packages on the development host.
set -euo pipefail
if [[ ! -f /.dockerenv || "$PWD" != /qa || $EUID != 0 || ${CLEANUX_QA_GUEST:-} != 1 ]]; then
    echo "Expected the disposable CLeanux package test container." >&2
    exit 1
fi
export LC_ALL=C DEBIAN_FRONTEND=noninteractive
sha256sum -c SHA256SUMS
source /etc/os-release
helper=/usr/libexec/cleanux/cleanux-helper
policy=/usr/share/polkit-1/actions/org.cleanux.helper.policy
desktop=/usr/share/applications/CLeanux.desktop # cleanux.desktop in the RPM
card=/usr/share/metainfo/org.cleanux.app.metainfo.xml
entry=/usr/share/swcatalog/xml/org.cleanux.app.xml
action=org.cleanux.helper.execute
source=/etc/apt/sources.list.d/cleanux.sources
key=/usr/share/keyrings/cleanux-archive-keyring.asc
notices=/usr/share/doc/cleanux/THIRD-PARTY-NOTICES
ping='{"protocol_version":2,"action":"ping","echo":"package-check"}'
case "$ID" in
    ubuntu | debian)
        deb=(./*.deb)
        [[ $(dpkg-deb -f "$deb" Package) == cleanux ]]
        [[ $(dpkg-deb -f "$deb" Homepage) == https://* && $(dpkg-deb -f "$deb" Section) == utils ]]
        apt-get update
        apt-get install -y --no-install-recommends ca-certificates
        # What the installer of 1.1.0 left: the same repository in the older format.
        old=/etc/apt/sources.list.d/cleanux.list
        echo "deb [arch=amd64 signed-by=$key] https://mimmocrazy.github.io/cleanux-apt stable main" >"$old"
        apt-get install -y --no-install-recommends "$deb" dbus desktop-file-utils diffutils appstream
        # These minimal images do not unpack documentation, so it is read from the package.
        dpkg-deb --fsys-tarfile "$deb" | tar -xO ".$notices" | cmp - THIRD-PARTY-NOTICES
        dpkg-query -S "$helper" | grep -Fx "cleanux: $helper"
        # The package brings its own repository, once, and APT accepts its signature.
        [[ ! -e "$old" ]]
        [[ $(stat -c '%u:%g:%a' "$source" "$key" | sort -u) == 0:0:644 ]]
        apt-get update 2>&1 | tee update.txt
        if grep -E '^[WE]:' update.txt; then exit 1; fi
        apt-cache policy cleanux | grep -F https://mimmocrazy.github.io/cleanux-apt
        ;;
    fedora)
        dnf -y install ./*.rpm dbus-daemon desktop-file-utils diffutils appstream
        package=$(rpm -qf --qf '%{NAME}' "$helper")
        [[ $package == cleanux ]]
        rpm -V "$package"
        test "$(stat -c '%u:%g:%a' "$notices")" = 0:0:644
        cmp THIRD-PARTY-NOTICES "$notices"
        # The package brings its own repository, with the key that signed it.
        source=/etc/yum.repos.d/cleanux.repo
        key=/etc/pki/rpm-gpg/RPM-GPG-KEY-cleanux
        [[ $(stat -c '%u:%g:%a' "$source" "$key" | sort -u) == 0:0:644 ]]
        dnf repolist --enabled | grep -E '^cleanux +CLeanux'
        # The AppImage needs only itself to be opened. Every licence a notice names is inside.
        chmod +x ./*.AppImage # GitHub hands files from one job to the next without this bit.
        ./*.AppImage --appimage-extract >/dev/null
        cmp THIRD-PARTY-NOTICES "squashfs-root$notices"
        for name in GPL-2 GPL-3 LGPL-2 LGPL-2.1 LGPL-3; do
            test -s "squashfs-root/usr/share/common-licenses/$name"
        done
        desktop=/usr/share/applications/cleanux.desktop
        ;;
    *) exit 1 ;;
esac
test "$(stat -c '%u:%g:%a' "$helper")" = 0:0:755
test "$(stat -c '%u:%g:%a' "$policy")" = 0:0:644
test "$(stat -c '%u:%g:%a' /usr/bin/cleanux)" = 0:0:755
cmp cleanux-helper "$helper"
cmp org.cleanux.helper.policy "$policy"
desktop-file-validate "$desktop"
grep -Fxq Name=CLeanux "$desktop"
# The software store reads this card, and finds the logo through the menu entry it names.
test "$(stat -c '%u:%g:%a' "$card")" = 0:0:644
appstreamcli validate --no-net "$card"
# The store finds the package by name in this catalogue, before any repository is refreshed.
test "$(stat -c '%u:%g:%a' "$entry")" = 0:0:644
appstreamcli validate --no-net "$entry"
appstreamcli refresh-cache --force
appstreamcli dump org.cleanux.app | grep -F '<pkgname>cleanux</pkgname>'
grep -Fq "<launchable type=\"desktop-id\">${desktop##*/}</launchable>" "$card"
ldd /usr/bin/cleanux > links.txt
if grep 'not found' links.txt; then exit 1; fi
command -v pkexec
mkdir -p /run/dbus
dbus-uuidgen --ensure
dbus-daemon --system --fork
pkaction --action-id "$action" --verbose | tee action.txt
grep -Fq "$helper" action.txt
if grep -Fq org.freedesktop.policykit.exec.allow_gui action.txt; then exit 1; fi
echo "$ping" | "$helper" | grep -F '"result":"pong","echo":"package-check"'
rc=0
reply=$(echo '{}' | "$helper") || rc=$?
[[ $rc == 2 && $reply == *'"status":"rejected"'* ]]
echo "PASS $PRETTY_NAME package, dependencies, permissions, policy and helper protocol"
if [[ $ID != fedora ]]; then
    apt-get remove -y cleanux
else
    rpm -e "$package"
fi
for f in /usr/bin/cleanux "$helper" "$policy" "$desktop" "$card" "$entry" "$source" "$key" "$notices"; do
    [[ ! -e "$f" && ! -L "$f" ]] || { echo "Left behind: $f"; exit 1; }
done
if [[ $ID == fedora && -e ${notices%/*} ]]; then echo "Left behind: ${notices%/*}"; exit 1; fi
echo "PASS $PRETTY_NAME removal"
