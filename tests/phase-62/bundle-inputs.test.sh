#!/usr/bin/env bash
# Simulate a group-writable checkout and inspect the inputs at the Tauri boundary.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
mkdir -p target/release node_modules/.bin src-tauri/icons packaging/{polkit,linux}
cp "$repo/src-tauri/tauri.conf.json" src-tauri/
cp "$repo"/src-tauri/icons/*.png src-tauri/icons/
cp "$repo"/packaging/polkit/*.policy packaging/polkit/
cp "$repo"/packaging/linux/* packaging/linux/
touch target/release/{cleanux,cleanux-helper}
echo notices > target/release/THIRD-PARTY-NOTICES
chmod 775 target/release/cleanux*
chmod 664 target/release/THIRD-PARTY-NOTICES src-tauri/icons/*.png packaging/polkit/*.policy packaging/linux/*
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
    let expected = fs.readFileSync(source, 'latin1');
    // An RPM's menu entry is cleanux.desktop, and its store card has to name that one.
    if (bundles === 'rpm' && source.endsWith('.metainfo.xml')) {
        const renamed = expected.replace('"desktop-id">CLeanux.', '"desktop-id">cleanux.');
        assert.notEqual(renamed, expected);
        expected = renamed;
    }
    assert.equal(fs.readFileSync(file, 'latin1'), expected);
}
function checkEntry(file, [origin, menuEntry]) {
    assert.equal(mode(file), 0o644);
    const entry = fs.readFileSync(file, 'utf8');
    assert.ok(entry.includes(`<components version="1.0" origin="${origin}">`));
    assert.ok(entry.includes(`"desktop-id">${menuEntry}.desktop<`));
    assert.ok(entry.includes('<pkgname>cleanux</pkgname>'));
}
process.chdir('src-tauri');
icon.forEach((file, i) => checkData(file, original.icon[i]));
assert.deepEqual(Object.keys(linux), bundles.split(','));
for (const format of Object.keys(linux)) {
    const { files } = original.linux[format];
    // Only an installed package has a page in the store: an AppImage carries no catalogue.
    const entryPath = '/usr/share/swcatalog/xml/org.cleanux.app.xml';
    const entry = linux[format].files[entryPath];
    delete linux[format].files[entryPath];
    if (format === 'appimage') assert.equal(entry, undefined);
    else checkEntry(entry, format === 'rpm' ? ['cleanux', 'cleanux'] : ['cleanux-stable-main', 'CLeanux']);
    assert.deepEqual(Object.keys(linux[format].files), Object.keys(files));
    for (const [dest, source] of Object.entries(files)) {
        const file = linux[format].files[dest];
        if (source.endsWith('/cleanux-helper')) assert.equal(mode(file), 0o755);
        else checkData(file, source);
    }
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
