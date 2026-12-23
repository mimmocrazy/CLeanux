// Tauri's RPM writer preserves input permissions, including group write bits
// from a developer's checkout. Stage data files without changing the checkout.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

process.umask(0o022);
const { bundle, productName, version } = JSON.parse(
	readFileSync('src-tauri/tauri.conf.json', 'utf8')
);
const release = 'target/release';
const staging = mkdtempSync(join(release, 'bundle-inputs-'));

const rpmName = productName.toLowerCase();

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

try {
	for (const binary of ['cleanux', 'cleanux-helper']) {
		chmodSync(join(release, binary), 0o755);
	}
	const files = { ...bundle.linux.rpm.files };
	for (const [destination, source] of Object.entries(files)) {
		if (destination.endsWith('.policy')) files[destination] = stage(source);
	}
	const config = {
		bundle: { icon: bundle.icon.map(stage), linux: { rpm: { files } } }
	};
	run('deb,appimage', config);

	// The bundler names the package after the product and splits its capitals, so "CLeanux" becomes
	// `c-leanux`, and that is what `dnf remove` would ask for. The deb is renamed once it is built
	// (fix-deb-package-name.sh); an RPM's header is checksummed, so the name has to be right when it
	// is written. The menu entry's name is in the template, and the file keeps the release's name.
	run('rpm', { productName: rpmName, ...config });
	const file = `-${version}-1.x86_64.rpm`;
	renameSync(
		join(release, 'bundle/rpm', rpmName + file),
		join(release, 'bundle/rpm', productName + file)
	);
} finally {
	rmSync(staging, { recursive: true, force: true });
}
