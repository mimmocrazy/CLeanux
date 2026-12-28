/**
 * Phase 70: the catalogue entry inside the package. Without it GNOME Software showed an installed
 * CLeanux as "cleanux", with no logo, no images and an unknown licence, until the computer had
 * downloaded the repository's own catalogue.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
		// The languages are side by side in the card and one after the other here: same sentences.
		const sentences = (doc: Document) =>
			[...doc.querySelectorAll('component *')]
				.filter((element) => element.children.length === 0)
				.map((element) => `${element.tagName}: ${element.textContent!.trim()}`)
				.sort();
		expect(sentences(entry)).toEqual(sentences(rest));
	});

	it('has one whole description per language, as a catalogue wants', () => {
		const descriptions = [...entry.querySelectorAll('component > description')];
		expect(descriptions.map((element) => element.getAttribute('xml:lang'))).toEqual([null, 'it']);
		expect(entry.querySelectorAll('description [*|lang]')).toHaveLength(0);
		const shape = (element: Element) => [...element.querySelectorAll('*')].map((child) => child.tagName);
		expect(shape(descriptions[1])).toEqual(shape(descriptions[0]));
	});

	// The clean systems of a release ask the same tool, but only after the tag is out.
	const tool = spawnSync('appstreamcli', ['--version']).status === 0;
	it.skipIf(!tool)('is accepted by the tool the stores read it with', () => {
		const folder = mkdtempSync(join(tmpdir(), 'cleanux-entry-'));
		try {
			const file = join(folder, 'entry.xml');
			writeFileSync(file, storeEntry(card, 'cleanux-stable-main'));
			const { status, stdout } = spawnSync('appstreamcli', ['validate', '--no-net', file], { encoding: 'utf8' });
			expect(status, stdout).toBe(0);
		} finally {
			rmSync(folder, { recursive: true });
		}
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
