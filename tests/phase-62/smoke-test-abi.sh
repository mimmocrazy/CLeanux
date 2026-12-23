#!/usr/bin/env bash
# Check the actual ELF requirements, including shared libraries in the AppImage.
set -euo pipefail
export LC_ALL=C
cd "${1:?pass the local QA output directory}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
image=(./*.AppImage)
[[ ${#image[@]} == 1 && -f "$image" ]]
offset=$(7z l "$image" | awk '/^Offset = / {print $3}')
[[ "$offset" =~ ^[0-9]+$ ]]
unsquashfs -no-progress -o "$offset" -d "$work/app" "$image" >/dev/null
test -x "$work/app/AppRun"
test -x "$work/app/usr/bin/cleanux"
test ! -e "$work/app/usr/libexec/cleanux/cleanux-helper"
if find "$work/app/usr/lib" -name 'libwayland-*.so*' -print | grep .; then
    echo 'Bundled Wayland libraries can break the host EGL driver' >&2
    exit 1
fi
grep -q 'apprun-hooks' "$work/app/AppRun"
grep -q '^export GIO_MODULE_DIR=' "$work/app/AppRun" "$work/app/apprun-hooks/linuxdeploy-plugin-gtk.sh"
desktop-file-validate "$work/app/usr/share/applications/CLeanux.desktop"
python3 - "$work/app" <<'PY'
import pathlib, re, subprocess, sys

root = pathlib.Path(sys.argv[1])
limit = (2, 39)
versions = {}
for path in [pathlib.Path("cleanux"), pathlib.Path("cleanux-helper"), *root.rglob("*")]:
    if path.is_symlink() or not path.is_file():
        continue
    with path.open("rb") as stream:
        if stream.read(4) != b"\x7fELF":
            continue
    data = subprocess.check_output(["readelf", "--version-info", "--wide", path], text=True)
    needed = data.partition("Version needs section")[2]
    symbols = re.findall(r"Name: GLIBC_(\d+(?:\.\d+)+)", needed)
    if symbols:
        versions[path] = max(tuple(map(int, s.split("."))) for s in symbols)
for binary in (pathlib.Path("cleanux"), pathlib.Path("cleanux-helper"), root/"usr/bin/cleanux"):
    if binary not in versions:
        sys.exit(f"Missing ELF version information for {binary}")
print(f"ELF files using glibc: {len(versions)}, maximum GLIBC_{'.'.join(map(str, max(versions.values())))}")
for path, version in versions.items():
    if version > limit:
        print(f"{path} requires GLIBC_{'.'.join(map(str,version))}")
if max(versions.values()) > limit:
    sys.exit("Package exceeds the Ubuntu 24.04 glibc baseline")
PY
