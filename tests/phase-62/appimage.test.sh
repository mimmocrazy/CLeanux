#!/usr/bin/env bash
# Simulate Tauri's AppRun layout and staged linuxdeploy plugin without downloads.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
export XDG_CACHE_HOME="$work/test cache"
mkdir -p "$XDG_CACHE_HOME/tauri" tools
cat > test.AppImage <<'SH'
#!/usr/bin/env bash
set -eu
case "$1" in
    --appimage-offset) echo 21 ;;
    --appimage-extract)
        mkdir -p squashfs-root/{apprun-hooks,usr/bin,usr/lib}
        cd squashfs-root
        mkdir -p usr/share/doc/lib{one,two}
        echo 'The full text is in /usr/share/common-licenses/LGPL-2.1.' > usr/share/doc/libone/copyright
        echo '(/usr/share/common-licenses/GPL, /usr/share/common-licenses/NONE)' > usr/share/doc/libtwo/copyright
        touch usr/lib/{libwayland-client.so.0,libwayland-egl.so.1,libgtk-3.so.0}
        touch usr/bin/cleanux AppRun.wrapped
        chmod 755 usr/bin/cleanux
        echo "export ${GTK_VAR}=\"\$APPDIR/usr/lib/gio/modules\"" > apprun-hooks/linuxdeploy-plugin-gtk.sh
        echo 'source "$APPDIR/apprun-hooks/linuxdeploy-plugin-gtk.sh"' > AppRun
        echo 'exec "$APPDIR/AppRun.wrapped" "$@"' >> AppRun
        ;;
    *) exit 1 ;;
esac
SH
plugin=tools/linuxdeploy-plugin-appimage.AppImage
cat > "$plugin" <<'SH'
#!/usr/bin/env bash
set -eu
[[ $1 == --appdir && -x "$2/AppRun.wrapped" && -e "$2/usr/lib/libgtk-3.so.0" ]]
[[ ! -e "$2/usr/lib/libwayland-client.so.0" && ! -e "$2/usr/lib/libwayland-egl.so.1" ]]
if [[ $GTK_VAR == GIO_MODULE_DIR ]]; then
    if grep -q GIO_EXTRA_MODULES "$2/AppRun"; then exit 1; fi
else
    grep -Fq 'export GIO_MODULE_DIR="$GIO_EXTRA_MODULES"' "$2/AppRun"
fi
# The licences the packaged notices name travel with them, as files and not as links.
(cd "$2/usr/share/common-licenses" && [[ $(echo *) == 'GPL LGPL-2.1' && ! -L GPL ]] &&
    cmp GPL /usr/share/common-licenses/GPL && cmp LGPL-2.1 /usr/share/common-licenses/LGPL-2.1)
[[ $(stat -c %s "$LDAI_RUNTIME_FILE") == 21 ]]
printf '#!/bin/sh\necho 21\n' > "$LDAI_OUTPUT"
chmod 755 "$LDAI_OUTPUT"
exit "$PLUGIN_STATUS"
SH
chmod 755 test.AppImage "$plugin"
cp test.AppImage original
export GTK_VAR=GIO_EXTRA_MODULES
if PLUGIN_STATUS=1 bash "$repo/scripts/normalize-appimage.sh" test.AppImage; then
    echo 'Failed packaging must preserve the original AppImage' >&2
    exit 1
fi
cmp original test.AppImage
PLUGIN_STATUS=0 bash "$repo/scripts/normalize-appimage.sh" test.AppImage
if cmp -s original test.AppImage || compgen -G 'normalize-*' >/dev/null; then exit 1; fi
cp original test.AppImage
GTK_VAR=GIO_MODULE_DIR PLUGIN_STATUS=0 bash "$repo/scripts/normalize-appimage.sh" test.AppImage
cp original test.AppImage
if GTK_VAR=UNKNOWN PLUGIN_STATUS=0 bash "$repo/scripts/normalize-appimage.sh" test.AppImage; then exit 1; fi
cmp original test.AppImage
mv "$plugin" "$XDG_CACHE_HOME/tauri/"
if PLUGIN_STATUS=0 bash "$repo/scripts/normalize-appimage.sh" test.AppImage 2>/dev/null; then exit 1; fi
cmp original test.AppImage
echo 'AppImage packaging and failure handling passed'
