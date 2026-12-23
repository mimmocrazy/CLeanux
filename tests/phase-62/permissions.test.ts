import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const policyFile = 'org.cleanux.helper.policy';
const helper = '/usr/libexec/cleanux/cleanux-helper';

it('binds the administrator prompt to the packaged helper and local active users', () => {
	const source = readFileSync(`packaging/polkit/${policyFile}`, 'utf8');
	const doc = new DOMParser().parseFromString(source, 'application/xml');
	expect(doc.querySelector('parsererror')).toBeNull();
	expect(doc.querySelectorAll('action')).toHaveLength(1);
	const action = doc.querySelector('action')!;
	expect(action.id).toBe('org.cleanux.helper.execute');
	for (const role of ['allow_any', 'allow_inactive']) {
		expect(action.querySelector(`defaults > ${role}`)?.textContent).toBe('no');
	}
	expect(['auth_admin', 'auth_admin_keep']).toContain(action.querySelector('defaults > allow_active')?.textContent);
	const annotation = (key: string) =>
		action.querySelector(`annotate[key="org.freedesktop.policykit.exec.${key}"]`)?.textContent;
	expect(annotation('path')).toBe(helper);
	expect(annotation('allow_gui')).toBeUndefined();
	for (const format of ['deb', 'rpm']) {
		const files = config.bundle.linux[format].files;
		expect(files[helper]).toBe('../target/release/cleanux-helper');
		expect(files[`/usr/share/polkit-1/actions/${policyFile}`]).toBe(`../packaging/polkit/${policyFile}`);
	}
});

it('keeps script loading local in the packaged WebView', () => {
	const directives = new Map<string, string[]>();
	for (const rule of config.app.security.csp.split(';')) {
		const [name, ...values] = rule.trim().split(/\s+/);
		directives.set(name, values);
	}
	expect(directives.get('default-src')).toEqual(["'self'"]);
	for (const name of ['script-src', 'script-src-elem', 'script-src-attr']) {
		const values = directives.get(name);
		if (values) expect(values.every((v) => v === "'self'" || v === "'none'")).toBe(true);
	}
	expect(config.app.security.dangerousDisableAssetCspModification ?? false).toBe(false);
	const capability = JSON.parse(readFileSync('src-tauri/capabilities/main.json', 'utf8'));
	expect(capability.windows).toEqual(['main']);
	expect(capability.remote).toBeUndefined();
});
