#!/usr/bin/env bash
# Reuse the packaging tools and runtime already fetched by Tauri. The graphics
# driver is loaded from the host and must resolve its own Wayland client ABI.
set -euo pipefail
[[ $# == 1 && -x "$1" ]] || { echo "Expected one freshly built AppImage" >&2; exit 1; }
image=$(realpath "$1")
# Tauri 2.13 stages the architecture-specific plugin beside this bundle.
plugin="$(dirname "$image")/tools/linuxdeploy-plugin-appimage.AppImage"
[[ -f $plugin && -x $plugin && ! -L $plugin ]] || { echo "Missing Tauri AppImage plugin: $plugin" >&2; exit 1; }
work=$(mktemp -d "$(dirname "$image")/normalize-XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
cd "$work"
offset=$("$image" --appimage-offset)
[[ $offset =~ ^[1-9][0-9]*$ ]]
head -c "$offset" "$image" > runtime
"$image" --appimage-extract >/dev/null
app="$work/squashfs-root"
test -x "$app/usr/bin/cleanux"
find "$app/usr/lib" -name 'libwayland-*.so*' \( -type f -o -type l \) -delete

# The notices of the packaged libraries name the full licences by their path on Debian and
# Ubuntu, and other systems have nothing there.
licences=usr/share/common-licenses
mkdir -p "$app/$licences"
grep -rhoE "/$licences/[A-Za-z0-9.+-]*[A-Za-z0-9]" "$app/usr/share/doc" | sort -u |
    while read -r licence; do
        # A notice can misspell a name, and then there is no such text on any system.
        [[ -f $licence ]] || { echo "No $licence on this system" >&2; continue; }
        install -m 644 "$licence" "$app/$licences/"
    done
test -s "$app/$licences/LGPL-2.1"

# Current GTK hooks already isolate the packaged modules. Older hooks
# only extend the search path and can load incompatible host GVfs modules.
hook="$app/apprun-hooks/linuxdeploy-plugin-gtk.sh"
grep -q 'AppRun.wrapped' "$app/AppRun"
grep -q 'apprun-hooks' "$app/AppRun"
if ! grep -q '^export GIO_MODULE_DIR=' "$hook"; then
    grep -q '^export GIO_EXTRA_MODULES=' "$hook"
    if ! grep -q '^export GIO_MODULE_DIR=' "$app/AppRun"; then
        sed -i '/^exec .*AppRun\.wrapped/i export GIO_MODULE_DIR="$GIO_EXTRA_MODULES"\nunset GIO_EXTRA_MODULES' "$app/AppRun"
    fi
    grep -q '^export GIO_MODULE_DIR=' "$app/AppRun"
fi
chmod 755 "$app/AppRun.wrapped"
find "$app" -type d -exec chmod 755 {} +
export APPIMAGE_EXTRACT_AND_RUN=1 LDAI_RUNTIME_FILE="$work/runtime" LDAI_OUTPUT="$work/fixed.AppImage"
"$plugin" --appdir "$app"
test -x "$LDAI_OUTPUT"
[[ $("$LDAI_OUTPUT" --appimage-offset) == "$offset" ]]
mv -- "$LDAI_OUTPUT" "$image"
