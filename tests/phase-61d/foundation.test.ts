/**
 * Phase 61D — the type and surface system the whole app now stands on.
 *
 * - The face is Inter v4 Variable with its optical-size axis, bundled locally: the closest
 *   redistributable twin of SF Pro, whose Display cut takes over at title sizes the way SF
 *   Display does. Archivo, the 61A choice, is gone from tokens, imports and dependencies.
 * - JetBrains Mono stays, for paths, versions, pids and unit ids only.
 * - Tracking depends on size, Apple-style: looser captions, tighter titles.
 * - Labels are sentence case. Nothing in `src/` shouts in capitals.
 * - Refresh lives in the page header. The per-section Refresh pill and the Toolbar it sat in
 *   are deleted, not hidden.
 * - Red belongs to the confirm step: the rewritten screens carry no danger colour of their own.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_CSS, NIGHT, ROOT, stripComments } from '../phase-61a/tokenSheet';

function walk(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? walk(path) : [path];
	});
}

const SOURCES = walk(join(ROOT, 'src')).filter((p) => /\.(svelte|ts|css)$/.test(p));
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

describe('the typeface', () => {
	it('names Inter Variable first for display and body', () => {
		expect(NIGHT.get('--font-display')).toMatch(/^'Inter Variable'/);
		expect(NIGHT.get('--font-body')).toMatch(/^'Inter Variable'/);
	});

	it('lets the browser pick the optical size from the rendered size', () => {
		expect(APP_CSS).toMatch(/font-optical-sizing:\s*auto/);
	});

	it.each(['src/main.ts', 'src/gallery/main.ts'])('%s loads the opsz axis, not a static cut', (file) => {
		expect(read(file)).toContain("import '@fontsource-variable/inter/opsz.css'");
	});

	it('keeps JetBrains Mono as the data face', () => {
		expect(NIGHT.get('--font-data')).toMatch(/^'JetBrains Mono'/);
		expect(read('src/main.ts')).toContain('@fontsource/jetbrains-mono');
	});

	it('has dropped Archivo everywhere', () => {
		const pkg = JSON.parse(read('package.json'));
		expect(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })).not.toContain('@fontsource-variable/archivo');
		const offenders = SOURCES.filter((p) => /archivo/i.test(readFileSync(p, 'utf8'))).map((p) => relative(ROOT, p));
		expect(offenders).toEqual([]);
	});

	it('retires the width tokens Inter has no axis for', () => {
		expect([...NIGHT.keys()].filter((k) => k.startsWith('--font-stretch'))).toEqual([]);
	});
});

describe('size-dependent tracking', () => {
	const STEPS = ['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl'];

	it('has a tracking token for every step of the scale', () => {
		for (const step of STEPS) {
			expect(NIGHT.has(`--text-${step}`), `--text-${step}`).toBe(true);
			expect(NIGHT.has(`--tracking-${step}`), `--tracking-${step}`).toBe(true);
		}
	});

	it('tightens as the size grows', () => {
		const em = STEPS.map((step) => parseFloat(NIGHT.get(`--tracking-${step}`) ?? 'NaN'));
		for (let i = 1; i < em.length; i++) expect(em[i]).toBeLessThanOrEqual(em[i - 1]);
		expect(em[0]).toBeGreaterThan(0);
		expect(em[em.length - 1]).toBeLessThan(0);
	});
});

describe('labels and surfaces', () => {
	it('sets nothing in capitals with text-transform', () => {
		const offenders = SOURCES.filter((p) => /text-transform:\s*uppercase/.test(stripComments(readFileSync(p, 'utf8')))).map(
			(p) => relative(ROOT, p),
		);
		expect(offenders).toEqual([]);
	});

	it('rounds controls at 11px and panels at 18px', () => {
		expect(NIGHT.get('--radius-md')).toBe('11px');
		expect(NIGHT.get('--radius-lg')).toBe('18px');
		expect(NIGHT.get('--radius-pill')).toBe('9999px');
	});

	it('gives two-line rows a 56px height token', () => {
		expect(NIGHT.get('--row-height-tall')).toBe('3.5rem');
	});

	it('a container row, with its muted second line, uses the tall row', () => {
		expect(read('src/lib/ContainerRow.svelte')).toMatch(/min-height:\s*var\(--row-height-tall\)/);
	});
});

describe('one Refresh, in the header', () => {
	it.each(['src/lib/RefreshButton.svelte', 'src/lib/Toolbar.svelte'])('%s is deleted', (file) => {
		expect(existsSync(join(ROOT, file))).toBe(false);
	});

	it('no source imports either of them', () => {
		const offenders = SOURCES.filter((p) => /from '[^']*\/(RefreshButton|Toolbar)\.svelte'/.test(readFileSync(p, 'utf8'))).map(
			(p) => relative(ROOT, p),
		);
		expect(offenders).toEqual([]);
	});

	it('the shell wires Disk, Updates, Ports and Docker to the header Refresh', () => {
		const app = read('src/App.svelte');
		for (const view of ['diskView', 'updatesView', 'portsView', 'dockerView']) {
			expect(app, view).toMatch(new RegExp(`bind:this=\\{${view}\\}`));
		}
		expect(app).toMatch(/tab === 'docker'[^{]*\{\s*return \{\s*run: \(\) => dockerView\?\.rescan\(\)/);
	});
});

describe('red belongs to the confirm step', () => {
	const SCREENS = [
		'src/lib/DiskView.svelte',
		'src/lib/DiskTree.svelte',
		'src/lib/FilesystemBars.svelte',
		'src/lib/UpdatesView.svelte',
		'src/lib/AptUpdatesCard.svelte',
		'src/lib/SnapUpdatesCard.svelte',
		'src/lib/FlatpakUpdatesCard.svelte',
		'src/lib/PortsView.svelte',
		'src/lib/SocketList.svelte',
		'src/lib/IdentifyBanner.svelte',
		'src/lib/DockerView.svelte',
		'src/lib/StackList.svelte',
		'src/lib/ContainerRow.svelte',
		'src/lib/DockerCleanupCard.svelte',
		'src/lib/LogDrawer.svelte',
		'src/lib/EnvPanel.svelte',
	];

	it.each(SCREENS)('%s carries no danger colour or danger button', (file) => {
		const source = stripComments(read(file));
		expect(source).not.toMatch(/--color-danger/);
		expect(source).not.toMatch(/btn-danger/);
	});
});
