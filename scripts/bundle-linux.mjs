// Tauri's RPM writer preserves input permissions, including group write bits
// from a developer's checkout. Stage data files without changing the checkout.
import { execFileSync } from 'node:child_process';
import {
	chmodSync,
	copyFileSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { basename, join, relative } from 'node:path';
import { storeEntry } from './store-entry.mjs';

process.umask(0o022);
const { bundle, productName, version } = JSON.parse(
	readFileSync('src-tauri/tauri.conf.json', 'utf8')
);
const release = 'target/release';
const staging = mkdtempSync(join(release, 'bundle-inputs-'));

const rpmName = productName.toLowerCase();
const cardPath = '/usr/share/metainfo/org.cleanux.app.metainfo.xml';
const entryPath = '/usr/share/swcatalog/xml/org.cleanux.app.xml';

function run(bundles, config) {
	const args = ['bundle', '--bundles', bundles, '--config', JSON.stringify(config)];
	execFileSync('node_modules/.bin/tauri', args, { stdio: 'inherit' });
}

function stage(source) {
	const output = join(staging, basename(source));
	copyFileSync(join('src-tauri', source), output);
	chmodSync(output, 0o644);
	return relative('src-tauri', output);
}

// The entry is made from the card that goes in the same package, menu entry's name included.
function addStoreEntry(files, origin) {
	const output = join(staging, `org.cleanux.app.${origin}.xml`);
	writeFileSync(output, storeEntry(readFileSync(join('src-tauri', files[cardPath]), 'utf8'), origin));
	chmodSync(output, 0o644);
	files[entryPath] = relative('src-tauri', output);
}

try {
	for (const binary of ['cleanux', 'cleanux-helper']) {
		chmodSync(join(release, binary), 0o755);
	}
	const icon = bundle.icon.map(stage);
	const stageData = (files) =>
		Object.fromEntries(
			Object.entries(files).map(([destination, source]) => [
				destination,
				source.endsWith('/cleanux-helper') ? source : stage(source)
			])
		);
	const { deb, appimage, rpm } = bundle.linux;
	const debFiles = stageData(deb.files);
	addStoreEntry(debFiles, 'cleanux-stable-main');
	const linux = {
		deb: { files: debFiles },
		appimage: { files: stageData(appimage.files) }
	};
	run('deb,appimage', { bundle: { icon, linux } });

	// The bundler names the package after the product and splits its capitals, so "CLeanux" becomes
	// `c-leanux`, and that is what `dnf remove` would ask for. The deb is renamed once it is built
	// (fix-deb-package-name.sh); an RPM's header is checksummed, so the name has to be right when it
	// is written. The menu entry's name is in the template, and the file keeps the release's name.
	const files = stageData(rpm.files);
	// The menu entry is named after the product too, and the store card has to point at it.
	const card = join('src-tauri', files[cardPath]);
	const entry = (name) => `<launchable type="desktop-id">${name}.desktop</launchable>`;
	const text = readFileSync(card, 'utf8');
	if (!text.includes(entry(productName))) throw new Error('The store card names no menu entry');
	writeFileSync(card, text.replace(entry(productName), entry(rpmName)));
	addStoreEntry(files, 'cleanux');
	run('rpm', { productName: rpmName, bundle: { icon, linux: { rpm: { files } } } });
	const file = `-${version}-1.x86_64.rpm`;
	renameSync(
		join(release, 'bundle/rpm', rpmName + file),
		join(release, 'bundle/rpm', productName + file)
	);
} finally {
	rmSync(staging, { recursive: true, force: true });
}
