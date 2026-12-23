// Tauri's RPM writer preserves input permissions, including group write bits
// from a developer's checkout. Stage data files without changing the checkout.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

process.umask(0o022);
const { bundle } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const release = 'target/release';
const staging = mkdtempSync(join(release, 'bundle-inputs-'));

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
	const config = { bundle: { icon: bundle.icon.map(stage), linux: { rpm: { files } } } };
	execFileSync('node_modules/.bin/tauri', ['bundle', '--config', JSON.stringify(config)], {
		stdio: 'inherit'
	});
} finally {
	rmSync(staging, { recursive: true, force: true });
}
