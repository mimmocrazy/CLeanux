#!/usr/bin/env bash
# Simulate a group-writable checkout and inspect the inputs at the Tauri boundary.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
mkdir -p target/release node_modules/.bin src-tauri/icons packaging/polkit
cp "$repo/src-tauri/tauri.conf.json" src-tauri/
cp "$repo"/src-tauri/icons/*.png src-tauri/icons/
cp "$repo"/packaging/polkit/*.policy packaging/polkit/
touch target/release/{cleanux,cleanux-helper}
chmod 775 target/release/cleanux*
chmod 664 src-tauri/icons/*.png packaging/polkit/*.policy
cat > node_modules/.bin/tauri <<'JS'
#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const original = require(path.resolve('src-tauri/tauri.conf.json')).bundle;
const [command, option, bundles, configOption, json] = process.argv.slice(2);
assert.deepEqual([command, option, configOption], ['bundle', '--bundles', '--config']);
const { productName, bundle } = JSON.parse(json);
const { icon, linux } = bundle;
const mode = file => fs.statSync(file).mode & 0o7777;
assert.equal(mode('target/release/cleanux'), 0o755);
assert.equal(icon.length, original.icon.length);
function checkData(file, source) {
    assert.equal(mode(file), 0o644);
    assert.equal(mode(source), 0o664);
    assert.deepEqual(fs.readFileSync(file), fs.readFileSync(source));
}
process.chdir('src-tauri');
icon.forEach((file, i) => checkData(file, original.icon[i]));
for (const [dest, source] of Object.entries(original.linux.rpm.files)) {
    const file = linux.rpm.files[dest];
    if (dest.endsWith('.policy')) checkData(file, source);
    else assert.equal(mode(file), 0o755);
}
fs.appendFileSync('../invoked', `${bundles} ${productName ?? 'as configured'}\n`);
if (bundles === 'rpm') {
    const { version } = JSON.parse(fs.readFileSync('tauri.conf.json'));
    fs.mkdirSync('../target/release/bundle/rpm', { recursive: true });
    fs.writeFileSync(`../target/release/bundle/rpm/${productName}-${version}-1.x86_64.rpm`, '');
}
JS
chmod +x node_modules/.bin/tauri
umask 002
node "$repo/scripts/bundle-linux.mjs"
diff invoked - <<'EOF'
deb,appimage as configured
rpm cleanux
EOF
compgen -G 'target/release/bundle/rpm/CLeanux-*-1.x86_64.rpm' >/dev/null
! compgen -G 'target/release/bundle-inputs-*' || exit 1
rm invoked packaging/polkit/*.policy
if node "$repo/scripts/bundle-linux.mjs" 2>/dev/null || [[ -e invoked ]]; then
    echo 'Bundler accepted a missing policy'
    exit 1
fi
! compgen -G 'target/release/bundle-inputs-*' || exit 1
echo 'Linux bundle permissions and missing policy checks passed'
