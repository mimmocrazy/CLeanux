#!/usr/bin/env bash
# Phase 63: the uninstall preview (unprivileged) against the real helper (root), on real package
# managers. Everything happens in throwaway containers; the host's packages are never touched.
# Needs Docker and the network, which is why `make check` leaves it out.
#
#   bash tests/phase-63/smoke-test-containers.sh [image...]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)

if [[ ${1:-} != --guest ]]; then
    root=$(cd "$here/../.." && pwd)
    out="$root/target/phase-63-static"
    images=("$@")
    [[ $# -gt 0 ]] || images=(ubuntu:22.04 ubuntu:24.04 fedora:44 almalinux:9)
    # Static, so one build runs on every glibc below.
    export RUSTFLAGS='-C target-feature=+crt-static' CARGO_TARGET_DIR="$out"
    target=x86_64-unknown-linux-gnu
    (cd "$root" && cargo build -q --target "$target" -p cleanux-helper &&
        cargo build -q --target "$target" -p cleanux-updates --example plan_removal)
    pids=()
    for image in "${images[@]}"; do
        docker run --rm -v "$here:/test:ro" -v "$out/$target/debug:/bin63:ro" "$image" \
            bash /test/smoke-test-containers.sh --guest >"$out/${image//:/-}.log" 2>&1 &
        pids+=($!)
    done
    failed=0
    for i in "${!images[@]}"; do
        log="$out/${images[$i]//:/-}.log"
        if wait "${pids[$i]}"; then echo "PASS ${images[$i]}"; else failed=1; echo "FAIL ${images[$i]}"; fi
        grep -E '^(ok|not ok|parity)' "$log" | sed 's/^/  /' || tail -5 "$log"
    done
    exit "$failed"
fi

[[ -f /.dockerenv && $EUID == 0 ]] || { echo "Only for a disposable container." >&2; exit 1; }
export LC_ALL=C DEBIAN_FRONTEND=noninteractive
source /etc/os-release
base_image=/tmp/base-image
if [[ $ID == ubuntu ]]; then
    manager=apt library=libonig5 base=mount
    # Docker images turn apt's package cache off, which a real system never does.
    rm -f /etc/apt/apt.conf.d/docker-clean
    # The uninstall must keep configuration files even where apt is told to purge.
    echo 'APT::Get::Purge "true";' >/etc/apt/apt.conf.d/99purge
    installed() { dpkg-query -W -f='${db:Status-Abbrev}${Package}\n' | sed -n 's/^ii *//p' | sort; }
    installed >"$base_image"
    apt-get update -q
    apt-get install -yq --no-install-recommends jq git python3-yaml
else
    manager=dnf library=oniguruma base=bash
    installed() { rpm -qa --qf '%{NAME}\n' | sort; }
    installed >"$base_image"
    dnf install -yq jq git python3-pyyaml
fi

rc=0
check() { if eval "$2"; then echo "ok $1"; else echo "not ok $1"; rc=1; fi; }
plan() { setpriv --reuid 1000 --regid 1000 --clear-groups /bin63/examples/plan_removal "$manager" "$1"; }
packages() { sed -E 's/.*"packages":(\[[^]]*\]).*/\1/'; }
uninstall() {
    printf '{"protocol_version":2,"action":"uninstall_%s_package","selector":"%s","confirmed_removals":%s}' \
        "$manager" "$1" "$2" | /bin63/cleanux-helper 2>/dev/null || true
}

before=$(installed)
shown=$(plan "$library")
echo "ok preview as uid 1000: $shown"
check "the preview names jq as a dependent" '[[ $shown == *\"jq* && $shown == *\"blocked\":null* ]]'

only=$(packages <<<"$shown" | grep -oE "\"$library[^\"]*\"" | head -1)
reply=$(uninstall "$library" "[$only]")
check "an incomplete list is refused and names jq" '[[ $reply == *"not the one you confirmed"*jq* ]]'
check "and nothing was removed" '[[ $(installed) == "$before" ]]'

shown=$(plan "$base")
check "the preview blocks $base" '[[ $shown == *\"blocked\":\"* ]]'
reply=$(uninstall "$base" "$(packages <<<"$shown")")
check "the helper refuses $base too" '[[ $reply != *\"status\":\"ok\"* && $(installed) == "$before" ]]'
echo "ok its reason: ${reply:0:200}"

# Every package added to the base image that the preview would allow, with one name too many: the helper then refuses, and its
# message shows any other difference between the two lists. Nothing is removed.
matched=0 differed=0 blocked=0 unplanned=0
deadline=$((SECONDS + 30))
for name in $(shuf --random-source=/bin63/cleanux-helper < <(comm -13 "$base_image" <(echo "$before"))); do
    ((SECONDS < deadline)) || break
    if ! shown=$(plan "$name" 2>&1); then
        unplanned=$((unplanned + 1))
        echo "no preview for $name: ${shown:0:400}"
        continue
    fi
    if [[ $shown != *'"blocked":null'* ]]; then blocked=$((blocked + 1)); continue; fi
    extra=zzz-not-real
    [[ $manager == apt ]] || extra+=.x86_64
    list=$(packages <<<"$shown")
    reply=$(uninstall "$name" "${list%]},\"$extra\"]")
    if [[ $reply == *"confirmed: it would no longer remove $extra. Nothing"* ]]; then
        matched=$((matched + 1))
    else
        differed=$((differed + 1))
        echo "parity differs for $name: shown $list, helper said ${reply:0:300}"
    fi
done
echo "parity: $matched same, $differed different, $blocked blocked, $unplanned without a preview"
check "preview and helper agree" '((matched > 0 && differed == 0))'
check "and still nothing was removed" '[[ $(installed) == "$before" ]]'

shown=$(plan "$library")
reply=$(uninstall "$library" "$(packages <<<"$shown")")
check "the confirmed uninstall goes through" '[[ $reply == *\"status\":\"ok\"* ]]'
gone=$(comm -23 <(echo "$before") <(installed) | paste -sd' ')
expected=$(packages <<<"$shown" | tr -d '[]"' | tr ',' '\n' | sed -E 's/\.(x86_64|noarch)$//' | sort | paste -sd' ')
check "exactly the listed packages are gone: $gone" '[[ "$gone" == "$expected" ]]'
exit "$rc"
