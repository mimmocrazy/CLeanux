#!/usr/bin/env bash
# Phase 76 — runs cleanux-brew against a real Homebrew, in containers it removes afterwards.
#
# By hand, because it needs Docker, the network, and an image of about 2 GB, which is kept.
# Another image: CLEANUX_BREW_IMAGE=name tests/phase-76/smoke-test-brew.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

image=${CLEANUX_BREW_IMAGE:-ghcr.io/homebrew/brew:latest}
box=cleanux-brew-real-$$
trap 'docker rm -f "$box" "$box-offline" >/dev/null 2>&1 || true' EXIT

binary=$(cargo test -p cleanux-brew --test phase76_brew_real --no-run --message-format=json |
    sed -n 's/.*"executable":"\([^"]*phase76_brew_real[^"]*\)".*/\1/p' | tail -1)
[ -x "$binary" ] || { echo "the test was not built" >&2; exit 1; }

run_test() { # container, test
    docker cp -q "$binary" "$1:/tmp/brew-real"
    docker exec -e CLEANUX_BREW_THROWAWAY=1 "$1" /tmp/brew-real --ignored --nocapture --exact "$2"
}

# At the same time as the rest: most of it is waiting for downloads to give up.
docker run -d --network none --name "$box-offline" "$image" sleep 1h >/dev/null
run_test "$box-offline" no_index_and_no_network_is_an_error_and_not_an_empty_list &
offline=$!

echo "== preparing old versions"
docker run -d --name "$box" "$image" sleep 1h >/dev/null
docker exec -i -e HOMEBREW_NO_AUTO_UPDATE=1 -e HOMEBREW_NO_ASK=1 -e HOMEBREW_NO_ANALYTICS=1 \
    "$box" bash -euo pipefail -c "$(cat <<'PREPARE'
brew install --quiet jq tree hello
brew install --quiet --cask font-fira-code
prefix=$(brew --prefix)
older() { # formula, made-up version: renames the folder and the links to it
    local real
    real=$(ls "$prefix/Cellar/$1")
    mv "$prefix/Cellar/$1/$real" "$prefix/Cellar/$1/$2"
    ln -sfn "../Cellar/$1/$2" "$prefix/opt/$1"
    ln -sfn "../../../Cellar/$1/$2" "$prefix/var/homebrew/linked/$1"
}
older jq 1.7.0
older oniguruma 6.9.9
older tree 2.0.0
brew pin tree
cp -a "$prefix/Cellar/hello/$(ls "$prefix/Cellar/hello")" "$prefix/Cellar/hello/2.0"
font="$prefix/Caskroom/font-fira-code"
version=$(ls "$font")
mv "$font/$version" "$font/6.1"
[ ! -d "$font/.metadata/$version" ] || mv "$font/.metadata/$version" "$font/.metadata/6.1"
head -c 100000 /dev/zero >"$(brew --cache)/downloads/0000--orphan"
mv "$(brew --cache)/downloads/0000--orphan" "$(brew --cache)/downloads/orphan"
PREPARE
)" >/dev/null

echo "== everything"
run_test "$box" everything_works_on_a_real_homebrew
wait "$offline"
echo "all good"
