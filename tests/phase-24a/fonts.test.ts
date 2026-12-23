/**
 * Phase 24A — Outfit replaces Inter as the app's primary font.
 *
 * `--font-display` and `--font-body` move to Outfit; `--font-data` (JetBrains Mono) is
 * untouched, since it is confirmed as the sole authoritative font for numeric/data content.
 * `@fontsource/manrope` was an unused dependency (verified by grep before this phase) and is
 * removed rather than kept around unreferenced.
 *
 * Phase 61A rewrote the Outfit assertions on purpose: the "Spec Sheet" redesign replaces Outfit
 * with Archivo (variable, width axis), self-hosted from `@fontsource-variable/archivo`. Its
 * condensed width is what sets spec labels and column heads. The Inter/Manrope exclusions and
 * the JetBrains Mono data face are unchanged.
 *
 * Phase 61D rewrote them again, on purpose: the developer asked for a professional, Apple-like
 * face. SF Pro cannot be redistributed outside Apple platforms, so the UI moves to Inter v4
 * (variable, optical-size axis), self-hosted from `@fontsource-variable/inter` — the closest
 * licensable twin, whose Display optical size does what SF Display does at title sizes. That
 * reverses this file's original "no Inter" pin, which was a 24A choice against Inter v3 static.
 * Outfit and Manrope stay excluded; JetBrains Mono stays the data face.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const CSS = readFileSync(join(ROOT, 'src/app.css'), 'utf8');
const MAIN_TS = readFileSync(join(ROOT, 'src/main.ts'), 'utf8');
const PACKAGE_JSON = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

function token(name: string): string {
	return CSS.match(new RegExp(`${name.replace(/[-]/g, '\\-')}:\\s*([^;]+);`))?.[1] ?? '';
}

describe('the design tokens name Inter as the primary sans face', () => {
	it('--font-display carries Inter Variable', () => {
		expect(token('--font-display')).toContain('Inter Variable');
	});

	it('--font-body carries Inter Variable', () => {
		expect(token('--font-body')).toContain('Inter Variable');
	});

	it('neither token still names Outfit', () => {
		expect(token('--font-display')).not.toContain('Outfit');
		expect(token('--font-body')).not.toContain('Outfit');
	});

	it('neither token still names Archivo', () => {
		expect(token('--font-display')).not.toContain('Archivo');
		expect(token('--font-body')).not.toContain('Archivo');
	});

	it('--font-data is untouched: JetBrains Mono remains the sole data face', () => {
		expect(token('--font-data')).toContain('JetBrains Mono');
	});
});

describe('the font pipeline imports Inter, self-hosted', () => {
	it('imports the variable Inter with its optical-size axis', () => {
		expect(MAIN_TS).toContain('@fontsource-variable/inter/opsz.css');
	});

	it('imports no Outfit weight anymore', () => {
		expect(MAIN_TS).not.toMatch(/@fontsource\/outfit/);
	});

	it('imports no Archivo anymore', () => {
		expect(MAIN_TS).not.toMatch(/archivo/);
	});

	it('still imports JetBrains Mono, unchanged', () => {
		for (const weight of ['400', '500', '600']) {
			expect(MAIN_TS).toContain(`@fontsource/jetbrains-mono/${weight}.css`);
		}
	});
});

describe('package.json reflects the same swap', () => {
	it('declares @fontsource-variable/inter as a dependency', () => {
		expect(PACKAGE_JSON.dependencies).toHaveProperty('@fontsource-variable/inter');
	});

	it('no longer declares @fontsource-variable/archivo', () => {
		expect(PACKAGE_JSON.dependencies).not.toHaveProperty('@fontsource-variable/archivo');
	});

	it('no longer declares @fontsource/outfit', () => {
		expect(PACKAGE_JSON.dependencies).not.toHaveProperty('@fontsource/outfit');
	});

	it('no longer declares @fontsource/inter', () => {
		expect(PACKAGE_JSON.dependencies).not.toHaveProperty('@fontsource/inter');
	});

	it('no longer declares the unused @fontsource/manrope', () => {
		expect(PACKAGE_JSON.dependencies).not.toHaveProperty('@fontsource/manrope');
	});

	it('still declares @fontsource/jetbrains-mono', () => {
		expect(PACKAGE_JSON.dependencies).toHaveProperty('@fontsource/jetbrains-mono');
	});
});
