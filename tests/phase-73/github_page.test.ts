/**
 * Phase 73 — the page people meet first on GitHub: every picture and link in it exists, the files
 * come before the script, the addresses are the real ones, and the words promise nothing.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const readme = read('README.md');
const pages = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md'];
const REPO = 'https://github.com/mimmocrazy/CLeanux';

/** Where a page points to: Markdown links and pictures, and the same in HTML. */
const targets = (text: string) =>
	[...text.matchAll(/\]\(([^)\s]+)\)|(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
/** GitHub's own rule for the address of a heading, for the plain headings used here. */
const anchors = (text: string) =>
	[...text.matchAll(/^#+ (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-'));

describe('links', () => {
	it.each(pages)('%s points only to files and headings that exist and are published', (page) => {
		for (const target of targets(read(page)).filter((t) => !/^https?:/.test(t))) {
			const [file, heading] = target.split('#');
			if (file !== '') {
				expect(existsSync(join(root, file)), `${page}: ${file}`).toBe(true);
				// Pages are ignored by git unless named; an ignored one would be a dead link on GitHub.
				const ignored = (() => {
					try {
						execFileSync('git', ['check-ignore', '-q', '--no-index', file], { cwd: root });
						return true;
					} catch (error) {
						if ((error as { status: number }).status === 1) return false;
						throw error;
					}
				})();
				expect(ignored, `${file} is ignored by git`).toBe(false);
			}
			if (heading) expect(anchors(read(file || page)), `${page}: #${heading}`).toContain(heading);
		}
	});

	it('downloads have the names every release carries', () => {
		const script = read('scripts/fixed-names.sh');
		const names = [...readme.matchAll(/releases\/latest\/download\/([\w.]+)/g)].map((m) => m[1]);
		const packages = [...new Set(names)].filter((name) => /\.(deb|rpm|AppImage)$/.test(name));
		expect(packages).toHaveLength(3);
		for (const name of packages) expect(script).toContain(name);
		expect(new Set(names)).toEqual(new Set([...packages, 'SHA256SUMS', 'install.sh']));
	});
});

describe('the first screen', () => {
	const loop = readFileSync(join(root, 'assets/loop.webp'));

	it('plays by itself, for ever, and stays under 10 MB', () => {
		expect(readme).toContain('src="assets/loop.webp"');
		expect(statSync(join(root, 'assets/loop.webp')).size).toBeLessThan(10_000_000);
		const at = loop.indexOf('ANIM');
		expect(at).toBeGreaterThan(0);
		// ANIM: size (4 bytes), background colour (4), then how many times it plays; 0 is for ever.
		expect(loop.readUInt16LE(at + 12)).toBe(0);
	});

	it('sends people to the website to download and to look', () => {
		const first = readme.slice(0, readme.indexOf('## '));
		const site = 'https://cleanux.pages.dev/?r=github';
		expect(first).toContain(`<a href="${site}#download"><img src="assets/button-download.svg"`);
		expect(first).toContain(`<a href="${site}#demo"><img src="assets/button-try.svg"`);
		expect(first).toContain(`<a href="${site}"><img src="assets/button-website.svg"`);
		expect(first).toContain(`<a href="${site}#demo"><img src="assets/loop.webp"`);
		const install = readme.slice(readme.indexOf('## Install'));
		expect(install.indexOf(`${site}#download`)).toBeLessThan(install.indexOf('releases/latest/download/'));
	});

	it('shows the program before the install, and the files before the script', () => {
		const order = ['assets/loop.webp', '## What it shows', '## Install', 'CLeanux_amd64.deb', 'cleanux.sources <<', 'install.sh | bash', '## How it deletes'];
		const at = order.map((piece) => readme.indexOf(piece));
		expect(at).not.toContain(-1);
		expect(at).toEqual([...at].sort((a, b) => a - b));
	});

	it('says in words what every picture shows', () => {
		for (const [tag] of readme.matchAll(/<img [^>]+>/g)) expect(tag).toMatch(/alt="[^"]{2,}"/);
	});
});

describe('trust', () => {
	it('lists the addresses the packages use', () => {
		const official = readme.slice(readme.indexOf('## Official addresses'), readme.indexOf('## Take part'));
		const repository = read('packaging/linux/cleanux.sources').match(/^URIs: (.+)$/m)![1];
		for (const address of [REPO, 'https://cleanux.pages.dev', repository]) expect(official).toContain(address);
		// It answers apt and dnf, not a browser: as a link it would open GitHub's 404 page.
		expect(official).toContain(`\`${repository}\``);
	});

	it.each(pages)('%s makes no boast', (page) => {
		expect(read(page)).not.toMatch(
			/\b(boost|optimi[sz]\w*|faster|junk|military|zero[- ]trust|revolutionary|the best|blazing\w*|fabricated)\b/i
		);
	});
});

it('the tests do not count as the language CLeanux is written in', () => {
	const files = execFileSync('git', ['ls-files', '*.rs', '*.ts', '*.svelte', '*.sh'], { cwd: root, encoding: 'utf8' });
	const attributes = execFileSync('git', ['check-attr', '--stdin', 'linguist-detectable'], {
		cwd: root,
		encoding: 'utf8',
		input: files
	});
	const bytes: Record<string, number> = {};
	for (const line of attributes.trim().split('\n')) {
		const [file, , value] = line.split(': ');
		expect(value === 'false', file).toBe(file.startsWith('tests/'));
		if (value === 'false' || !existsSync(join(root, file))) continue;
		const kind = file.split('.').at(-1)!;
		bytes[kind] = (bytes[kind] ?? 0) + statSync(join(root, file)).size;
	}
	expect(Object.entries(bytes).sort((a, b) => b[1] - a[1])[0][0]).toBe('rs');
});
