/**
 * Phase 70: the catalogue entry inside the package. Without it GNOME Software showed an installed
 * CLeanux as "cleanux", with no logo, no images and an unknown licence, until the computer had
 * downloaded the repository's own catalogue.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { storeEntry } from '../../scripts/store-entry.mjs';

const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const card = read('packaging/linux/org.cleanux.app.metainfo.xml');
const parse = (text: string) => new DOMParser().parseFromString(text, 'application/xml');

describe('the store entry in the package', () => {
	const entry = parse(storeEntry(card, 'cleanux-stable-main'));
	const text = (selector: string) => entry.querySelector(selector)?.textContent?.trim();

	it('is one component, tied to the package by name', () => {
		expect(entry.querySelector('parsererror')).toBeNull();
		expect(entry.documentElement.tagName).toBe('components');
		expect(entry.querySelectorAll('component')).toHaveLength(1);
		expect(text('component > pkgname')).toBe('cleanux');
	});

	it('says what was missing from the page: name, licence, images', () => {
		expect(text('component > name')).toBe('CLeanux');
		expect(text('project_license')).toBe('Apache-2.0');
		expect(entry.querySelectorAll('screenshot')).toHaveLength(5);
	});

	it('is otherwise the card, without the release notes that would stay behind', () => {
		const rest = parse(card);
		rest.querySelector('releases')!.remove();
		entry.querySelector('pkgname')!.remove();
		const flat = (doc: Document) => doc.querySelector('component')!.textContent!.replace(/\s+/g, ' ').trim();
		expect(flat(entry)).toBe(flat(rest));
	});

	it('has the origin of the repository, or the store would list the app twice', () => {
		expect(entry.documentElement.getAttribute('origin')).toBe('cleanux-stable-main');
		const bundler = read('scripts/bundle-linux.mjs');
		expect(bundler).toContain("addStoreEntry(debFiles, 'cleanux-stable-main')");
		expect(bundler).toContain("addStoreEntry(files, 'cleanux')");
		expect(read('packaging/linux/cleanux.sources')).toMatch(/^Suites: stable\nComponents: main$/m);
		expect(read('scripts/build-rpm-repo.sh')).toContain('ORIGIN="cleanux"');
	});

	it('refuses a card it does not know', () => {
		expect(() => storeEntry('<component><id>other</id></component>', 'x')).toThrow();
	});
});
