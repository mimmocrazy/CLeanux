/**
 * Phase 31G, item 1 — the loading screen starts at millisecond zero, not after Svelte mounts.
 *
 * Before this, the window showed a blank canvas for about two seconds on a cold start.
 * `#boot-fallback` in `index.html` is static markup, painted before any script runs at all.
 *
 * Phase 64 made it the only loading screen of the start: `main.ts` no longer swaps it for a copy
 * drawn by the app, `src/lib/boot.ts` takes it away when the app is ready. What it draws is
 * covered by `tests/phase-64/boot.test.ts`; real timing needs a real window.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const INDEX_HTML = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
const MAIN_TS = readFileSync(join(process.cwd(), 'src/main.ts'), 'utf8');

describe('#boot-fallback', () => {
	it('is a sibling of #app, so mounting the app cannot touch it', () => {
		const page = new DOMParser().parseFromString(INDEX_HTML, 'text/html');
		const boot = page.getElementById('boot-fallback');
		expect(boot?.parentElement).toBe(page.body);
		expect(page.getElementById('app')?.parentElement).toBe(page.body);
		expect(page.getElementById('app')?.children).toHaveLength(0);
	});

	it('comes before the module script, so it paints before main.ts can run', () => {
		expect(INDEX_HTML.indexOf('id="boot-fallback"')).toBeGreaterThan(-1);
		expect(INDEX_HTML.indexOf('id="boot-fallback"')).toBeLessThan(INDEX_HTML.indexOf('/src/main.ts'));
	});

	it('says what is happening to assistive technology', () => {
		expect(INDEX_HTML).toMatch(/id="boot-fallback"\s+role="status"\s+aria-label="Starting CLeanux"/);
	});

	it('names its keyframes apart from the app\'s own', () => {
		const names = [...INDEX_HTML.matchAll(/@keyframes ([\w-]+)/g)].map((match) => match[1]);
		expect(names.length).toBeGreaterThan(0);
		for (const name of names) expect(name).toMatch(/^boot-/);
	});

	it('stands still under reduced motion', () => {
		const reduced = INDEX_HTML.slice(INDEX_HTML.indexOf('@media (prefers-reduced-motion: reduce)'));
		expect(reduced).toMatch(/\.boot-tide,\s*#boot-fallback \.boot-wave\s*\{\s*animation:\s*none/);
	});

	it('is not removed by main.ts: the preferences are still on their way at that point', () => {
		expect(MAIN_TS).not.toMatch(/\.remove\(\)/);
	});
});
