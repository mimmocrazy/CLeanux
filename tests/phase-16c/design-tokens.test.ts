import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

// Guards against exactly the drift the Phase 16C restyling review found: DESIGN.md's
// front-matter and src/app.css's :root block are two independent sources of truth for
// the same tokens, and nothing enforces they agree — until this test reads both live
// files and cross-checks them, so a future edit to one without the other fails `make test`.

const designMdPath = resolve(__dirname, '../../DESIGN.md');
const appCssPath = resolve(__dirname, '../../src/app.css');

const designMd = readFileSync(designMdPath, 'utf-8');
const appCss = readFileSync(appCssPath, 'utf-8');

function frontMatter(source: string): string {
	const match = source.match(/^---\n([\s\S]*?)\n---/);
	if (!match) throw new Error('DESIGN.md has no YAML front matter block');
	return match[1];
}

function frontMatterColors(source: string): Record<string, string> {
	const block = frontMatter(source);
	const colorsSection = block.match(/colors:\n([\s\S]*?)\ntypography:/);
	if (!colorsSection) throw new Error('DESIGN.md front matter has no colors section');
	const colors: Record<string, string> = {};
	for (const line of colorsSection[1].matchAll(/^\s{2}([\w-]+):\s*"([^"]+)"/gm)) {
		colors[line[1]] = line[2].toLowerCase();
	}
	return colors;
}

function frontMatterTypeRole(source: string, role: 'display' | 'body' | 'data'): { fontFamily: string; fontWeight: number } {
	const block = frontMatter(source);
	const re = new RegExp(`${role}:\\s*\\n\\s*fontFamily:\\s*"([^"]+)"\\s*\\n\\s*fontWeight:\\s*(\\d+)`);
	const match = block.match(re);
	if (!match) throw new Error(`DESIGN.md front matter has no typography.${role} entry`);
	return { fontFamily: match[1].split(',')[0].trim(), fontWeight: Number(match[2]) };
}

function rootBlock(source: string): string {
	const match = source.match(/:root\s*\{([^}]*)\}/);
	if (!match) throw new Error('app.css has no top-level :root block');
	return match[1];
}

function cssVar(block: string, name: string): string {
	const match = block.match(new RegExp(`--${name}:\\s*([^;]+);`));
	if (!match) throw new Error(`app.css :root has no --${name} declaration`);
	return match[1].trim();
}

function cssColorVar(block: string, name: string): string {
	return cssVar(block, name).toLowerCase();
}

function cssFontFirstFace(block: string, name: string): string {
	const raw = cssVar(block, name);
	const firstToken = raw.split(',')[0].trim();
	return firstToken.replace(/^['"]|['"]$/g, '');
}

describe('DESIGN.md tokens match src/app.css :root', () => {
	const colors = frontMatterColors(designMd);
	const root = rootBlock(appCss);

	it.each(Object.entries(colors))('color token "%s" (%s) matches --color-%s in app.css', (key, hex) => {
		expect(cssColorVar(root, `color-${key}`)).toBe(hex);
	});

	it('display typeface and weight match --font-display / --font-weight-semibold', () => {
		const display = frontMatterTypeRole(designMd, 'display');
		expect(cssFontFirstFace(root, 'font-display')).toBe(display.fontFamily);
		expect(Number(cssVar(root, 'font-weight-semibold'))).toBe(display.fontWeight);
	});

	it('body typeface and weight match --font-body / --font-weight-normal', () => {
		const body = frontMatterTypeRole(designMd, 'body');
		expect(cssFontFirstFace(root, 'font-body')).toBe(body.fontFamily);
		expect(Number(cssVar(root, 'font-weight-normal'))).toBe(body.fontWeight);
	});

	it('data typeface and weight match --font-data / --font-weight-medium', () => {
		const data = frontMatterTypeRole(designMd, 'data');
		expect(cssFontFirstFace(root, 'font-data')).toBe(data.fontFamily);
		expect(Number(cssVar(root, 'font-weight-medium'))).toBe(data.fontWeight);
	});
});
