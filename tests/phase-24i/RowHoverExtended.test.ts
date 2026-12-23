/**
 * Phase 24I, item 2 — the ambient row-hover wash (Phase 24F/24H) extended to Cleaner and
 * Updates.
 *
 * It began as one tint per section. Phase 61D made it neutral ink on most lists, and Phase 64 on
 * all of them, through one token: hue says what a number measures, so a row under the pointer
 * cannot also be tinted by the page it is on.
 *
 * Flatpak and pacman offer no per-row choice, so their cards pass the shared list no selection.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');

function read(file: string): string {
	return readFileSync(join(SRC, 'lib', file), 'utf8');
}

function styleOf(source: string): string {
	return source.slice(source.indexOf('<style>'));
}

describe('ScanResultRow.svelte', () => {
	const source = read('ScanResultRow.svelte');

	it('takes no tint, and washes in the shared ink wash', () => {
		expect(source).not.toMatch(/--row-tint|\btint\b/);
		expect(styleOf(source)).toMatch(/\.scan-result-row:hover\s*\{[^}]*var\(--color-row-wash\)/);
	});

	// Phase 61C: the Cleaner's lists moved to the grouped ruled list; Docker's images and volumes
	// are the only rows left on this component.
	it.each(['CleanupView.svelte', 'DpkgView.svelte', 'FlatpakUnusedList.svelte', 'SnapRevisionsList.svelte'])(
		'%s no longer renders it',
		(file) => {
			expect(read(file)).not.toMatch(/<ScanResultRow\b/);
		}
	);
});

describe('no row is tinted by its section', () => {
	it('app.css defines no section tint', () => {
		expect(readFileSync(join(SRC, 'app.css'), 'utf8')).not.toMatch(/--metric-[a-z]+-tint\s*:/);
	});

	it.each(['CleanupView.svelte', 'DpkgView.svelte', 'SnapRevisionsList.svelte'])(
		'%s says a row is ticked with its checkbox, not with a coloured row',
		(file) => {
			expect(styleOf(read(file))).not.toMatch(/li\.selected[^{]*\{[^}]*--metric-/);
		}
	);
});

describe('Updates cards — interactive rows get the hover wash, the inert one does not', () => {
	// Phase 61D: the selectable rows take the app-wide neutral row hover, the same as every other
	// list, instead of a per-section tint.
	// The Phase 64 follow-up drew all five managers with one list, so the wash is written once.
	it('UpgradeList.svelte, the list every card draws, washes the row under the pointer', () => {
		expect(styleOf(read('UpgradeList.svelte'))).toMatch(/\.row:hover,[^{]*\{[^}]*var\(--color-row-wash\)/);
	});

	it.each(['AptUpdatesCard.svelte', 'SnapUpdatesCard.svelte', 'DnfUpdatesCard.svelte'])(
		'%s draws that list, with its selection',
		(name) => {
			expect(read(name)).toMatch(/<UpgradeList\b[\s\S]*?\{selected\}/);
		}
	);

	it('FlatpakUpdatesCard.svelte passes no selection — its rows are not interactive', () => {
		const source = read('FlatpakUpdatesCard.svelte');
		expect(source).not.toMatch(/:hover/);
		// The absence is because there's nothing to click: no selection state, no row handler.
		expect(source).not.toContain('class:selected');
	});

	it('PacmanUpdatesCard.svelte passes none either — pacman offers no per-package selection', () => {
		const source = read('PacmanUpdatesCard.svelte');
		expect(source).not.toMatch(/:hover/);
		expect(source).not.toContain('class:selected');
	});
});
