/**
 * Phase 68: the card that software stores read. The store shows whatever it says, so it is checked
 * against the files it talks about: the images, the menu entry, the version and the packages.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..');
const read = (path: string) => readFileSync(join(root, path));
const cardPath = 'packaging/linux/org.cleanux.app.metainfo.xml';
const card = new DOMParser().parseFromString(read(cardPath).toString(), 'application/xml');
const conf = JSON.parse(read('src-tauri/tauri.conf.json').toString());
const text = (selector: string) => card.querySelector(selector)?.textContent?.trim();

describe('the store card', () => {
	it('is about this app', () => {
		expect(text('component > id')).toBe(conf.identifier);
		expect(text('component > name')).toBe(conf.productName);
		expect(text('launchable')).toBe(`${conf.productName}.desktop`);
		expect(text('project_license')).toBe(JSON.parse(read('package.json').toString()).license);
		expect(text('component > summary')).toBe(conf.bundle.shortDescription);
		expect(text('url[type="homepage"]')).toBe(conf.bundle.homepage);
	});

	it('opens its release list with the version being built', () => {
		const releases = [...card.querySelectorAll('release')];
		expect(releases[0].getAttribute('version')).toBe(conf.version);
		expect(releases[0].querySelector('url')?.textContent).toMatch(
			new RegExp(`/releases/tag/v${conf.version.replaceAll('.', '\\.')}$`)
		);
	});

	it('shows five captioned images that exist, at the size it states', () => {
		const shots = [...card.querySelectorAll('screenshot')];
		expect(shots).toHaveLength(5);
		expect(shots.filter((shot) => shot.getAttribute('type') === 'default')).toEqual([shots[0]]);
		for (const shot of shots) {
			const image = shot.querySelector('image')!;
			const base = 'https://raw.githubusercontent.com/mimmocrazy/CLeanux/main/';
			const url = image.textContent!;
			expect(url.startsWith(`${base}assets/store/`)).toBe(true);
			const png = read(url.slice(base.length));
			expect(png.subarray(1, 4).toString()).toBe('PNG');
			expect(String(png.readUInt32BE(16))).toBe(image.getAttribute('width'));
			expect(String(png.readUInt32BE(20))).toBe(image.getAttribute('height'));
			expect(shot.querySelector('caption')?.textContent).toMatch(/^[A-Z].{20,100}[^.]$/);
		}
	});

	it('is found by the same words as the menu entry', () => {
		const template = read('packaging/linux/cleanux.desktop.hbs').toString();
		const words = (selector: string) =>
			[...card.querySelectorAll(selector)].map((word) => word.textContent).join(';');
		expect(template).toContain(`\nKeywords=${words('keyword:not([*|lang])')};\n`);
		expect(template).toContain(`\nKeywords[it]=${words('keyword[*|lang="it"]')};\n`);
		const categories = [...card.querySelectorAll('categories > category')];
		expect(template).toContain(
			`\nCategories=${categories.map((category) => category.textContent).join(';')};\n`
		);
	});

	it.each(['deb', 'rpm'])('is inside the %s', (format) => {
		expect(
			conf.bundle.linux[format].files['/usr/share/metainfo/org.cleanux.app.metainfo.xml']
		).toBe(`../${cardPath}`);
	});
});
