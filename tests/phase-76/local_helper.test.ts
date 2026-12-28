/**
 * Phase 76 — the helper of an image-based system asks for the password under the same rules.
 */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (file: string) => readFileSync(file, 'utf8');
const packaged = read('packaging/polkit/org.cleanux.helper.policy');
const local = read('packaging/polkit/org.cleanux.helper.local.policy');
const withoutComments = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');

it('differs from the packaged policy in the action and the path, and in nothing else', () => {
	expect(new DOMParser().parseFromString(local, 'application/xml').querySelector('parsererror')).toBeNull();
	const [before, action, after] = withoutComments(packaged).split(/(<action .*<\/action>)/);
	const at = (name: string, path: string) =>
		action
			.replace('org.cleanux.helper.execute', `org.cleanux.helper.${name}.execute`)
			.replace('>/usr/libexec/', `>${path}/libexec/`);
	// /usr/local is a link to /var/usrlocal there, and pkexec compares the end of the link.
	expect(withoutComments(local)).toBe(
		`${before}${at('local', '/usr/local')} ${at('varlocal', '/var/usrlocal')}${after}`
	);
});

it('is installed by the same script, in the place the installer announces', () => {
	const script = read('packaging/install-helper.sh');
	const installer = read('scripts/install.sh');
	const image = script.slice(script.indexOf('/run/ostree-booted'), script.indexOf('\nfi\n'));
	const value = (name: string) => image.match(new RegExp(`${name}="?([^"\\n]+)`))![1];
	expect(installer).toContain(`HELPER_LOCAL="${value('HELPER_DIR')}/cleanux-helper"`);
	expect(installer).toContain(`POLICY_LOCAL="${value('POLICY_DIR')}/${value('POLICY_FILE')}"`);
	expect(script.indexOf('/run/ostree-booted')).toBeLessThan(script.indexOf('install -d'));
});

it('is a file of the release, checked like the others', () => {
	const release = read('.github/workflows/release.yml');
	expect(release.split('packaging/polkit/org.cleanux.helper.local.policy')).toHaveLength(3);
});

it('makes polkit read its new folder, which it does not notice by itself', () => {
	const reload = 'systemctl reload polkit 2>/dev/null || systemctl try-restart polkit 2>/dev/null || true';
	for (const file of ['packaging/install-helper.sh', 'packaging/homebrew/cleanux.rb.in']) {
		const text = read(file);
		expect(text).toContain(reload);
		expect(text.indexOf('install -m 0644')).toBeLessThan(text.indexOf(reload));
	}
});
