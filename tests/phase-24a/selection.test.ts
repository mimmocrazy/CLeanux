/**
 * Phase 24A — text selection, carved out of the app-wide "act like a native app" rule.
 *
 * `src/app.css`'s global `body` rule sets `user-select: none` because CLeanux is an
 * application, not a document. This phase carves a narrow, testable exception into it:
 * anything set in `--font-data` (PIDs, ports, commands, paths, log lines, numeric readings)
 * plus a small number of non-interactive table-data cells (DiskTree's file/folder names)
 * becomes selectable, so the fact under the cursor can be copied without a dedicated copy
 * button. Navigation, the titlebar, tabs and action controls are asserted to stay opaque to
 * this rule.
 *
 * Source-level assertions throughout, in the style of `tests/phase-19a/tokens.test.ts` and
 * `tests/phase-23e/Accent.test.ts` — jsdom never resolves a CSS custom property, so a rendered
 * test could prove an attribute exists but never that the rule actually took effect.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const LIB = join(process.cwd(), 'src/lib');
const CSS = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');

function read(name: string): string {
	return readFileSync(join(LIB, name), 'utf8');
}

/**
 * Every `--font-data` occurrence, paired with whatever appears on the very next
 * non-blank line — the shape every real occurrence in the codebase takes after this phase.
 */
function fontDataFollowUps(source: string): string[] {
	const lines = source.split('\n');
	const follow: string[] = [];
	lines.forEach((line, i) => {
		if (line.includes('font-family: var(--font-data)')) {
			follow.push(lines[i + 1] ?? '');
		}
	});
	return follow;
}

/** Every component stylesheet under src/lib, as `[filename, source]`. */
const FONT_DATA_FILES = [
	'CleanupView.svelte',
	'SnapRevisionsList.svelte',
	'DpkgView.svelte',
	'FilesystemBars.svelte',
	'FlatpakUnusedList.svelte',
	'ContainerRow.svelte',
	'SocketList.svelte',
	'ScanResultRow.svelte',
	'AutostartList.svelte',
	'ProcessList.svelte',
	'UnitsList.svelte'
	// Phase 64: HomeView left — its figures are the UI face's tabular numerals; see below.
	// Phase 61D: DockerCleanupCard left — its total is the UI face's tabular numerals now.
	// Phase 61D: DiskTree left — its sizes and shares are the UI face's tabular numerals now
	// (mono is for paths, versions, pids and unit ids). Its names stay selectable; see below.
];

/** Navigation, chrome and action controls — never a reader of this carve-out. */
const NEVER_SELECTABLE = ['Titlebar.svelte', 'NavRail.svelte', 'InnerTabs.svelte', 'PageHeader.svelte'];

describe('the global rule still defaults the app to non-selectable', () => {
	it('body keeps user-select: none', () => {
		// Every rule whose selector list mentions `body`, not just the first one: Phase 39B added
		// an `html, body { height: 100%; overflow: hidden }` rule above this one, and matching a
		// single `body {` would now read that rule instead of the one under test. The claim here
		// is about the element, so it is checked against everything the element is given.
		const bodyRules = Array.from(CSS.matchAll(/(^|\n)[^{}]*\bbody\b[^{}]*\{([^}]*)\}/g))
			.map((match) => match[2])
			.join('\n');

		expect(bodyRules).toMatch(/user-select:\s*none/);
		expect(bodyRules).toMatch(/-webkit-user-select:\s*none/);
	});

	it('documents the carve-out next to the rule it modifies', () => {
		expect(CSS).toMatch(/Phase 24A.*user-select: text/s);
	});
});

describe('every --font-data site carves user-select: text back in', () => {
	it.each(FONT_DATA_FILES)('%s: every font-data rule is immediately followed by user-select: text', (name) => {
		const followUps = fontDataFollowUps(read(name));
		expect(followUps.length).toBeGreaterThan(0);
		for (const line of followUps) {
			expect(line).toContain('user-select: text');
		}
	});
});

describe('HomeView: a figure can still be copied', () => {
	it('the readings and the facts beside them are selectable', () => {
		const rule = read('HomeView.svelte').match(/\n\t\.reading-value,\s*\.facts dd\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(rule).toContain('user-select: text');
	});
});

describe('DiskTree: a name is selectable, but the button that opens a folder is not', () => {
	const source = read('DiskTree.svelte');

	it('the leaf-file .name rule is selectable', () => {
		const nameRule = source.match(/\n\t\.name\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(nameRule).toContain('user-select: text');
	});

	it('button.name overrides back to non-selectable, since it is the click target for opening a folder', () => {
		const buttonNameRule = source.match(/button\.name\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(buttonNameRule).toContain('user-select: none');
	});
});

describe('navigation, titlebar and tabs never become selectable', () => {
	it.each(NEVER_SELECTABLE)('%s sets no user-select: text anywhere', (name) => {
		expect(read(name)).not.toMatch(/user-select:\s*text/);
	});
});
