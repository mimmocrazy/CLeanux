#!/usr/bin/env bash
# Phase 65 — the one-time key setup, with a stand-in for `gh`: nothing leaves this computer.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bin" "$work/secrets" "$work/home"
mkdir -m 700 "$work/gnupg"
export GNUPGHOME="$work/gnupg" # for the check below; the script makes its own
cat >"$work/bin/gh" <<'SH'
#!/usr/bin/env bash
case "$1 $2" in
"auth status") ;;
"repo view") [[ -z "${NO_REPO:-}" ]] ;;
"secret list") ls "$FAKE/secrets" ;;
"secret set") cat >"$FAKE/secrets/$3" ;;
"api user") echo "42+someone@users.noreply.github.com" ;;
"repo deploy-key") cp "$4" "$FAKE/deploy.pub"; echo "$*" >"$FAKE/deploy-call" ;;
*) echo "unexpected: gh $*" >&2; exit 1 ;;
esac
SH
chmod +x "$work/bin/gh"

rc=0
check() { if eval "$2"; then echo "ok $1"; else echo "not ok $1"; failed=1; fi; }
failed=0
run() { # answer
	rc=0
	said="$(printf '%s\n' "$1" | env HOME="$work/home" PATH="$work/bin:$PATH" FAKE="$work" NO_REPO="${NO_REPO:-}" \
		bash scripts/setup-apt-publishing.sh 2>&1)" || rc=$?
}
backup="$work/home/cleanux-apt-signing-key.asc"

NO_REPO=1 run y
check "without the APT repository it stops" '[[ $rc != 0 && ! -e "$backup" ]]'
run n
check "answering no changes nothing" '[[ $rc != 0 && ! -e "$backup" && -z "$(ls "$work/secrets")" ]]'
run y
check "stores the signing key, and the same key as a private backup" '[[ $rc == 0 && "$(stat -c %a "$backup")" == 600 ]] && cmp -s "$backup" "$work/secrets/APT_SIGNING_KEY"'
check "stores the deploy key whose public half can write to the APT repository" \
	'chmod 600 "$work/secrets/CLEANUX_APT_DEPLOY_KEY" && [[ "$(ssh-keygen -y -f "$work/secrets/CLEANUX_APT_DEPLOY_KEY" | cut -d" " -f2)" == "$(cut -d" " -f2 "$work/deploy.pub")" ]] && grep -q -- "--repo mimmocrazy/cleanux-apt .*--allow-write" "$work/deploy-call"'
check "prints no key" '! grep -q "BEGIN" <<<"$said" && ! grep -qF "$(sed -n 4p "$backup")" <<<"$said"'
check "carries only the no-reply address" 'gpg --show-keys --with-colons "$backup" 2>/dev/null | grep -q "^uid.*42+someone@users.noreply.github.com"'
cp "$backup" "$work/first"
run y
check "running it again keeps the signing key" '[[ $rc == 0 ]] && cmp -s "$work/first" "$work/secrets/APT_SIGNING_KEY"'
rm "$backup"
run y
check "a stored key without its backup is never replaced" '[[ $rc != 0 ]] && cmp -s "$work/first" "$work/secrets/APT_SIGNING_KEY"'
exit "$failed"
