/**
 * Phase 64, third pass — the loading screen: a large wordmark with coloured waves in its letters,
 * which stays three seconds at least and then fades over the app loaded behind it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveBoot, SHOWN_MS } from '../../src/lib/boot';
import { WORD_PLATE, WORD_VIEWBOX, WORD_WAVES } from '../../src/lib/wordmark';
import { applyAppearance } from '../../src/lib/stores/appearance.svelte';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const INDEX = read('index.html');
const LOADER = read('src/lib/Loader.svelte');
const TOKENS = read('src/app.css');
const PAGE = new DOMParser().parseFromString(INDEX, 'text/html');

describe('one drawing in two places', () => {
	it('index.html holds the paths of wordmark.ts, literally', () => {
		const paths = [...PAGE.querySelectorAll('#boot-fallback path')].map((path) => path.getAttribute('d'));
		expect(paths).toEqual([...WORD_WAVES.map((wave) => wave.d), WORD_PLATE]);
		expect(PAGE.querySelector('.boot-plate')?.getAttribute('viewBox')).toBe(WORD_VIEWBOX);
	});

	it('both run at the same speeds', () => {
		for (const { tone } of WORD_WAVES) {
			const speed = (source: string, selector: string) =>
				source.slice(source.indexOf(`${selector} {`)).match(/animation-duration:\s*([\d.]+s)/)?.[1];
			expect(speed(INDEX, `.boot-${tone}`)).toBeDefined();
			expect(speed(INDEX, `.boot-${tone}`)).toBe(speed(LOADER, `.${tone}`));
		}
	});

	it('the literals of index.html are the palette of the stream', () => {
		for (const { tone } of WORD_WAVES) {
			const token = TOKENS.match(new RegExp(`--flow-${tone}:\\s*(#\\w+)`))?.[1];
			expect(INDEX.slice(INDEX.indexOf(`.boot-${tone} {`))).toMatch(new RegExp(`^[^}]*fill:\\s*${token};`));
		}
	});

	it('each wave is two equal halves, so its loop has no seam', () => {
		for (const { tone, d } of WORD_WAVES) {
			const ends = [...d.matchAll(/C[\d.]+ [\d.]+ [\d.]+ [\d.]+ ([\d.]+) ([\d.]+)/g)].map((match) => [+match[1], +match[2]]);
			const half = ends.length / 2;
			expect(ends.at(-1)?.[0], tone).toBe(800);
			expect(ends.slice(0, half).map(([, y]) => y), tone).toEqual(ends.slice(half).map(([, y]) => y));
		}
	});
});

describe('the first frame wears the theme chosen in the app', () => {
	const script = PAGE.querySelector('head script')?.textContent ?? '';
	afterEach(() => {
		localStorage.clear();
		document.documentElement.removeAttribute('data-scheme');
	});

	for (const choice of ['light', 'dark', 'system'] as const) {
		it(`${choice}: the same attribute the app sets`, () => {
			localStorage.setItem('cleanux.appearance', choice);
			new Function(script)();
			const early = document.documentElement.getAttribute('data-scheme');
			applyAppearance(choice);
			expect(early).toBe(document.documentElement.getAttribute('data-scheme'));
		});
	}
});

describe('how it leaves', () => {
	const boot = () => document.getElementById('boot-fallback');
	beforeEach(() => {
		vi.useFakeTimers();
		document.body.insertAdjacentHTML('beforeend', '<div id="boot-fallback"><div class="boot-word"></div></div>');
	});
	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
		boot()?.remove();
	});

	it('stays three seconds with the app already behind it', async () => {
		expect(SHOWN_MS).toBe(3000);
		leaveBoot();
		await vi.advanceTimersByTimeAsync(SHOWN_MS);
		expect(boot()).not.toHaveClass('boot-leaving');
		await vi.advanceTimersByTimeAsync(50);
		expect(boot()).toHaveClass('boot-leaving');
	});

	it('only fades: nothing is added to the page and the word does not move', async () => {
		leaveBoot();
		const before = document.body.children.length;
		await vi.advanceTimersByTimeAsync(SHOWN_MS + 50);
		expect(document.body.children).toHaveLength(before);
		expect(INDEX).not.toMatch(/boot-mark|boot-landing/);
		expect(INDEX.match(/#boot-fallback\.boot-leaving \{([^}]*)\}/)?.[1]).not.toMatch(/transform/);
	});

	it('can be called off before it starts', async () => {
		leaveBoot()();
		await vi.advanceTimersByTimeAsync(SHOWN_MS * 2);
		expect(boot()).not.toHaveClass('boot-leaving');
	});
});

describe('a page without a loading screen', () => {
	it('is left alone', () => {
		vi.useFakeTimers();
		expect(() => leaveBoot()()).not.toThrow();
		vi.useRealTimers();
	});
});
