#!/usr/bin/env node
// Phase 43. Three files each carry their own copy of the app's version number, and nothing
// enforced they agreed: `package.json`'s `.version`, the root `Cargo.toml`'s
// `[workspace.package].version` (inherited by every crate, including `src-tauri`), and
// `src-tauri/tauri.conf.json`'s own hardcoded `.version`. This script is the check — plain
// Node, no dependency, run from `make check-versions` (folded into `make lint`/`make check`).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

function readPackageJsonVersion() {
	const path = join(rootDir, 'package.json');
	const json = JSON.parse(readFileSync(path, 'utf8'));
	if (typeof json.version !== 'string') {
		throw new Error(`${path}: no "version" field`);
	}
	return { path, version: json.version };
}

function readWorkspaceCargoVersion() {
	const path = join(rootDir, 'Cargo.toml');
	const text = readFileSync(path, 'utf8');
	const workspaceStart = text.indexOf('[workspace.package]');
	if (workspaceStart === -1) {
		throw new Error(`${path}: no [workspace.package] section`);
	}
	const afterHeader = text.slice(workspaceStart);
	const match = afterHeader.match(/^version\s*=\s*"([^"]+)"/m);
	if (!match) {
		throw new Error(`${path}: no version = "..." under [workspace.package]`);
	}
	return { path, version: match[1] };
}

function readTauriConfVersion() {
	const path = join(rootDir, 'src-tauri', 'tauri.conf.json');
	const json = JSON.parse(readFileSync(path, 'utf8'));
	if (typeof json.version !== 'string') {
		throw new Error(`${path}: no "version" field`);
	}
	return { path, version: json.version };
}

function main() {
	const sources = [readPackageJsonVersion(), readWorkspaceCargoVersion(), readTauriConfVersion()];
	const versions = new Set(sources.map((s) => s.version));

	if (versions.size === 1) {
		console.log(`Versions agree: ${sources[0].version}`);
		return;
	}

	console.error('Version mismatch across the workspace:');
	for (const { path, version } of sources) {
		console.error(`  ${version.padEnd(12)} ${path}`);
	}
	process.exitCode = 1;
}

main();
