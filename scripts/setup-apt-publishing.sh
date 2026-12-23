#!/usr/bin/env bash
# One-time setup for .github/workflows/publish-apt.yml, run by the owner on their own computer:
# makes the key that signs the APT repository and the key that lets the workflow write to it, and
# stores both as secrets of the CLeanux repository. No key is ever printed.
#
# Safe to run again: the signing key is taken from its backup, never replaced. Replacing it would
# cut off everyone who already installed CLeanux from its updates.
set -euo pipefail

APP_REPO="${CLEANUX_APP_REPO:-mimmocrazy/CLeanux}"
APT_REPO="${CLEANUX_APT_REPO:-mimmocrazy/cleanux-apt}"
BACKUP="${CLEANUX_KEY_BACKUP:-$HOME/cleanux-apt-signing-key.asc}"

die() {
	echo "Error: $*" >&2
	exit 1
}
for tool in gh gpg ssh-keygen; do command -v "$tool" >/dev/null || die "$tool is needed."; done
gh auth status >/dev/null 2>&1 || die "sign in first with: gh auth login"
gh repo view "$APT_REPO" --json name >/dev/null 2>&1 || die "the repository $APT_REPO does not exist yet."
secrets="$(gh secret list --repo "$APP_REPO" --json name --jq '.[].name')"

if [[ -e "$BACKUP" ]]; then
	signing="taken from $BACKUP"
elif grep -qx APT_SIGNING_KEY <<<"$secrets"; then
	die "$APP_REPO already has a signing key, and its backup is not at $BACKUP. Nothing was changed."
else
	signing="new, with a backup in $BACKUP"
fi

echo "This will set up APT publishing:"
echo "  signing key   $signing"
echo "  deploy key    new, can write to $APT_REPO and nothing else"
echo "  secrets       APT_SIGNING_KEY and CLEANUX_APT_DEPLOY_KEY in $APP_REPO"
read -rp "Go ahead? [y/N] " answer || answer=""
[[ "$answer" == [yY] ]] || die "stopped. Nothing was changed."

umask 077
work="$(mktemp -d)"
export GNUPGHOME="$work/gnupg"
mkdir "$GNUPGHOME"
trap 'gpgconf --kill all 2>/dev/null || true; rm -rf -- "$work"' EXIT

if [[ ! -e "$BACKUP" ]]; then
	# GitHub's own no-reply address: the key is public and must not carry a personal one.
	address="$(gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"')"
	[[ "$address" =~ ^[0-9]+\+[A-Za-z0-9-]+@users\.noreply\.github\.com$ ]] || die "GitHub did not say who you are."
	gpg --batch --quiet --passphrase '' --quick-gen-key "CLeanux APT repository <$address>" ed25519 sign never
	gpg --batch --quiet --armor --export-secret-keys >"$work/key.asc"
	grep -q 'BEGIN PGP PRIVATE KEY BLOCK' "$work/key.asc" || die "the key could not be made."
	mv -n "$work/key.asc" "$BACKUP"
fi
gpg --batch --quiet --import "$BACKUP" 2>/dev/null || true
fingerprint="$(gpg --batch --list-secret-keys --with-colons | awk -F: '/^fpr/ { print $10; exit }')"
[[ -n "$fingerprint" ]] || die "$BACKUP does not hold a private key."
gh secret set APT_SIGNING_KEY --repo "$APP_REPO" <"$BACKUP"

ssh-keygen -q -t ed25519 -N '' -C "CLeanux publish-apt" -f "$work/deploy"
gh repo deploy-key add "$work/deploy.pub" --repo "$APT_REPO" --title "CLeanux publish-apt" --allow-write
gh secret set CLEANUX_APT_DEPLOY_KEY --repo "$APP_REPO" <"$work/deploy"

echo
echo "Done. Fingerprint of the signing key: $fingerprint"
echo "Keep $BACKUP somewhere safe, such as a password manager, then delete it from here."
echo "Without it the updates cannot be signed again if the secret is ever lost."
