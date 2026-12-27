/**
 * Phase 74: the app in half a screen.
 *
 * Whether a name is cut can only be measured in a browser, and `make narrow` does that on every
 * screen. These are the rules behind it that can be held without one, each paid for by a fault
 * seen while walking the screens.
 */
import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InnerTabs from '../../src/lib/InnerTabs.svelte';

const read = (path: string) => readFileSync(path, 'utf8');

/** The rules inside every `@container`/`@media` block that opens with `opening`. */
function blocks(css: string, opening: RegExp): string {
	let found = '';
	for (const match of css.matchAll(new RegExp(opening, 'g'))) {
		let depth = 0;
		for (let i = css.indexOf('{', match.index); i < css.length; i++) {
			if (css[i] === '{') depth++;
			if (css[i] === '}' && --depth === 0) {
				found += css.slice(match.index, i + 1);
				break;
			}
		}
	}
	return found;
}

describe('the least width of the window', () => {
	it('is half of a 1280 px screen, and the same in both places that declare it', () => {
		const config = JSON.parse(read('src-tauri/tauri.conf.json'));
		expect(config.app.windows[0].minWidth).toBe(640);
		expect(read('src-tauri/src/preferences.rs')).toMatch(/MIN_WINDOW_WIDTH: u32 = 640;/);
	});
});

describe('a column that leaves a narrow table', () => {
	/* WebKit keeps counting a `display: none` column of a fixed table in the table's least width
	   once it has been laid out, so the list ran past a window that had been made smaller. */
	it.each(['ProcessList', 'InstalledView'])('is folded to nothing in %s, never taken out of the layout', (name) => {
		const narrow = blocks(read(`src/lib/${name}.svelte`), /@container [^{]*max-width/);
		expect(narrow).toMatch(/width: 1px;/);
		for (const [, selector, body] of narrow.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
			if (/\bt[dh]\b|\.header\b/.test(selector)) expect(body, selector).not.toMatch(/display: none/);
		}
	});
});

describe('the inner tabs', () => {
	const tabs = [
		{ id: 'a', label: 'System & Trash' },
		{ id: 'b', label: 'Packages' },
		{ id: 'c', label: 'Configs' }
	];
	const real = globalThis.ResizeObserver;
	afterEach(() => {
		globalThis.ResizeObserver = real;
		vi.restoreAllMocks();
	});

	it('keep the one you are on in sight when the window is made smaller', () => {
		let resized: () => void = () => {};
		globalThis.ResizeObserver = class {
			constructor(callback: () => void) {
				resized = callback;
			}
			observe() {}
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver;
		const shown: Element[] = [];
		Element.prototype.scrollIntoView = function (this: Element) {
			shown.push(this);
		};
		render(InnerTabs, { tabs, active: 'c', onSelect: () => {} });
		shown.length = 0;
		resized();
		expect(shown).toEqual([screen.getByRole('tab', { name: 'Configs' })]);
	});
});

describe('the walk over every screen', () => {
	it('covers half a screen up to a wide one, and CI runs it', () => {
		expect(read('tests/phase-74/narrow/narrow.mjs')).toContain("'1440,800,683,640'");
		expect(read('Makefile')).toMatch(/^narrow:[\s\S]*?tests\/phase-74\/narrow\/narrow\.mjs/m);
		expect(read('.github/workflows/ci.yml')).toContain('run: make narrow');
	});
});
