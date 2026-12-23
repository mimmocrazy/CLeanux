/**
 * Phase 61D.1 — two shell fixes a unit test can pin by their CSS.
 *
 * - The titlebar strip lies over the header's actions, so it must let the pointer through: only
 *   the window controls (and the thin top edge kept for dragging) take clicks. The real
 *   pointer check runs in `make shots` (`tests/phase-61/visual/tour.mjs`, `hitTest`), against
 *   the WebKitGTK build, because a dispatched click in jsdom never asks what is on top.
 * - The rail's labels are set at the body size, not a step below it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');
const rule = (css: string, selector: string) =>
	css.match(new RegExp(`\\n\\t${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? '';

describe('the titlebar strip', () => {
	const css = read('src/lib/Titlebar.svelte');

	it('lets clicks through to the header beneath', () => {
		expect(rule(css, '.titlebar')).toMatch(/pointer-events:\s*none/);
	});

	it('keeps the controls and the top drag edge clickable', () => {
		expect(rule(css, '.controls')).toMatch(/pointer-events:\s*auto/);
		expect(rule(css, '.top-edge')).toMatch(/pointer-events:\s*auto/);
		expect(css).toMatch(/class="top-edge" data-tauri-drag-region/);
	});

	it('the shots tour fails when a header control is covered', () => {
		const tour = read('tests/phase-61/visual/tour.mjs');
		expect(tour).toMatch(/elementFromPoint/);
		expect(tour).toMatch(/process\.exit\(covered\.size > 0 \|\| refreshesSeen === 0 \? 1 : 0\)/);
	});
});

describe('the rail type', () => {
	const css = read('src/lib/NavRail.svelte');

	it('sets labels at the body size', () => {
		expect(rule(css, '.rail-item')).toMatch(/font-size:\s*var\(--text-base\)/);
	});

	it('sets figures a step below, never at caption size', () => {
		expect(rule(css, '.figure')).toMatch(/font-size:\s*var\(--text-sm\)/);
	});
});

describe('sticky list heads', () => {
	const STICKY = ['DiskTree', 'SocketList', 'ProcessList', 'InstalledView', 'AutostartList', 'UnitsList'];

	it('the scroll area names its top inset', () => {
		expect(rule(read('src/App.svelte'), 'main')).toMatch(/--scroll-inset-top:\s*0px/);
		expect(rule(read('src/App.svelte'), 'main')).toMatch(/padding:\s*var\(--scroll-inset-top\)/);
	});

	it.each(STICKY)('%s sticks flush to the viewport top, above its rows', (name) => {
		const css = read(`src/lib/${name}.svelte`);
		// Phase 64: DiskTree's picture sticks too, beside the rows, so the head is picked by its offset.
		const sticky =
			[...css.matchAll(/position:\s*sticky;[^}]*/g)].map((m) => m[0]).find((r) => r.includes('--scroll-inset-top')) ?? '';
		// Phase 64: inside a titled list the head stops under the title, which sticks at the top.
		const under = css.includes('<FoldGroup') ? 'var\\(--row-height\\) -' : '-1 \\*';
		expect(sticky).toMatch(new RegExp(`top:\\s*calc\\(${under} var\\(--scroll-inset-top, 0px\\)\\)`));
		// …and passes under that title while the list folds.
		expect(sticky).toMatch(/z-index:\s*(calc\()?var\(--z-sticky\)/);
	});
});
