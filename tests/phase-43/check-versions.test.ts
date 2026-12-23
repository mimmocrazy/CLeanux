/**
 * Phase 43 — `scripts/check-versions.mjs`, the anti-drift check that fails `make lint` (and so
 * `make check`) when `package.json`, the workspace `Cargo.toml` and `src-tauri/tauri.conf.json`
 * disagree on the app's version.
 *
 * The script resolves its three target files relative to its own location (one directory up),
 * so each test copies it into a throwaway fixture tree with exactly that shape — never the real
 * repo files — and runs it there with the real `node` binary, honoring the project's test-
 * isolation rule (dedicated fixtures, not the machine's own state).
 */
import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT_SOURCE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'check-versions.mjs');

let fixtureDir: string | null = null;

/** Builds a throwaway `<fixture>/{package.json,Cargo.toml,src-tauri/tauri.conf.json,scripts/check-versions.mjs}`
 *  tree — the exact shape the script expects relative to its own copied location — with the
 *  three given versions, and returns its root. */
function makeFixture(versions: { packageJson: string; cargoToml: string; tauriConf: string }): string {
	const dir = mkdtempSync(join(tmpdir(), 'cleanux-check-versions-'));
	fixtureDir = dir;

	writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture', version: versions.packageJson }));
	writeFileSync(
		join(dir, 'Cargo.toml'),
		`[workspace]\nmembers = ["fixture"]\n\n[workspace.package]\nversion = "${versions.cargoToml}"\nedition = "2021"\n`
	);
	mkdirSync(join(dir, 'src-tauri'));
	writeFileSync(
		join(dir, 'src-tauri', 'tauri.conf.json'),
		JSON.stringify({ productName: 'fixture', version: versions.tauriConf })
	);
	mkdirSync(join(dir, 'scripts'));
	copyFileSync(SCRIPT_SOURCE, join(dir, 'scripts', 'check-versions.mjs'));

	return dir;
}

function runScript(dir: string): { status: number; stdout: string; stderr: string } {
	// File-backed streams also work in isolated runners where Node cannot create
	// the socket pairs it uses for piped output.
	const stdout = join(dir, 'stdout');
	const stderr = join(dir, 'stderr');
	const out = openSync(stdout, 'w');
	const err = openSync(stderr, 'w');
	try {
		const result = spawnSync(process.execPath, [join(dir, 'scripts', 'check-versions.mjs')], {
			stdio: ['ignore', out, err]
		});
		if (result.error) throw result.error;
		if (result.status === null) throw new Error(`Version check stopped by ${result.signal}`);
		return { status: result.status, stdout: readFileSync(stdout, 'utf8'), stderr: readFileSync(stderr, 'utf8') };
	} finally {
		closeSync(out);
		closeSync(err);
	}
}

afterEach(() => {
	if (fixtureDir) {
		rmSync(fixtureDir, { recursive: true, force: true });
		fixtureDir = null;
	}
});

describe('check-versions.mjs (Phase 43)', () => {
	it('exits 0 and reports agreement when all three versions match', () => {
		const dir = makeFixture({ packageJson: '1.0.0', cargoToml: '1.0.0', tauriConf: '1.0.0' });

		const result = runScript(dir);

		expect(result.status).toBe(0);
		expect(result.stdout).toContain('Versions agree: 1.0.0');
	});

	it('exits non-zero and names every mismatching file when package.json disagrees', () => {
		const dir = makeFixture({ packageJson: '0.1.0', cargoToml: '1.0.0', tauriConf: '1.0.0' });

		const result = runScript(dir);

		expect(result.status).not.toBe(0);
		expect(result.stderr).toContain('Version mismatch across the workspace');
		expect(result.stderr).toContain('package.json');
		expect(result.stderr).toContain('0.1.0');
		expect(result.stderr).toContain('1.0.0');
	});

	it('exits non-zero when all three versions disagree with each other', () => {
		const dir = makeFixture({ packageJson: '1.0.0', cargoToml: '1.1.0', tauriConf: '1.2.0' });

		const result = runScript(dir);

		expect(result.status).not.toBe(0);
		expect(result.stderr).toContain('1.0.0');
		expect(result.stderr).toContain('1.1.0');
		expect(result.stderr).toContain('1.2.0');
	});
});
