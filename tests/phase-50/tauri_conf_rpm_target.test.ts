/**
 * Phase 50 — `src-tauri/tauri.conf.json` gains the rpm bundle target.
 *
 * A static assertion against the config file itself: no Tauri build runs in this suite (that
 * is `make build-release`'s job, exercised by CI's own build job), this just proves the
 * config says what the phase claims it says — the same role
 * `install-helper-single-source.test.ts` (Phase 43) plays for a shell script.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const configPath = join(
	dirname(fileURLToPath(import.meta.url)),
	'..',
	'..',
	'src-tauri',
	'tauri.conf.json'
);
const config = JSON.parse(readFileSync(configPath, 'utf8'));

describe('tauri.conf.json (Phase 50): rpm bundle target', () => {
	it('adds "rpm" to bundle.targets alongside the existing deb/appimage targets', () => {
		expect(config.bundle.targets).toEqual(expect.arrayContaining(['deb', 'appimage', 'rpm']));
	});

	it('gives bundle.linux.rpm the same files as bundle.linux.deb', () => {
		const deb = config.bundle.linux.deb;
		const rpm = config.bundle.linux.rpm;
		expect(rpm).toBeDefined();
		// Debian also asks for the licence in a file of its own; an RPM has it in its header.
		// The other two are for APT (tests/phase-68/apt-source.test.sh).
		const debianOnly = [
			'/usr/share/doc/cleanux/copyright',
			'/etc/apt/sources.list.d/cleanux.sources',
			'/usr/share/keyrings/cleanux-archive-keyring.asc'
		];
		const shared = Object.entries(deb.files).filter(([path]) => !debianOnly.includes(path));
		// And the RPM has two for DNF (tests/phase-69/rpm-source.test.sh).
		const fedoraOnly = ['/etc/yum.repos.d/cleanux.repo', '/etc/pki/rpm-gpg/RPM-GPG-KEY-cleanux'];
		const own = Object.entries(rpm.files).filter(([path]) => !fedoraOnly.includes(path));
		expect(Object.fromEntries(own)).toEqual(Object.fromEntries(shared));
	});

	it('uses the same desktop template for rpm as for deb', () => {
		expect(config.bundle.linux.rpm.desktopTemplate).toBe(config.bundle.linux.deb.desktopTemplate);
	});

	it('requires polkit on Fedora and pkexec or its legacy provider on Debian', () => {
		expect(config.bundle.linux.rpm.depends).toEqual(['polkit']);
		expect(config.bundle.linux.deb.depends).toEqual(['pkexec | policykit-1']);
	});
});
