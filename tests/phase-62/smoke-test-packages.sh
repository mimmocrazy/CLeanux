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
action=org.cleanux.helper.execute
ping='{"protocol_version":2,"action":"ping","echo":"package-check"}'
case "$ID" in
    ubuntu | debian)
        deb=(./*.deb)
        [[ $(dpkg-deb -f "$deb" Package) == cleanux ]]
        apt-get update
        apt-get install -y --no-install-recommends "$deb" dbus desktop-file-utils diffutils
        dpkg-query -S "$helper" | grep -Fx "cleanux: $helper"
        ;;
    fedora)
        dnf -y install ./*.rpm dbus-daemon desktop-file-utils diffutils
        package=$(rpm -qf --qf '%{NAME}' "$helper")
        [[ $package == cleanux ]]
        rpm -V "$package"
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
    apt-get purge -y cleanux
else
    rpm -e "$package"
fi
for f in /usr/bin/cleanux "$helper" "$policy" "$desktop"; do
    [[ ! -e "$f" && ! -L "$f" ]] || { echo "Left behind: $f"; exit 1; }
done
echo "PASS $PRETTY_NAME removal"
