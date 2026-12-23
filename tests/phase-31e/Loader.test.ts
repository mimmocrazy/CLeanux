/**
 * Phase 31E, item 1 — the Applications tab once went to a blank black screen on its first load.
 *
 * The letters were styled invisible and only an animation made them visible, so an animation that
 * never ran (plausible on WebKitGTK) left nothing at all. The guarantee outlived that drawing:
 * nothing in the loader may depend on an animation to be seen. These tests read the source,
 * because jsdom resolves no cascade and runs no animation.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCES = ['src/lib/Loader.svelte', 'index.html'].map(
	(path) => [path, readFileSync(join(process.cwd(), path), 'utf8')] as const
);

describe('a loader that is visible even if no animation ever runs', () => {
	for (const [path, source] of SOURCES) {
		it(`${path} hides nothing outside the fade that takes it away`, () => {
			const style = source.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
			const hidden = [...style.matchAll(/([^{}]+)\{[^{}]*(?:opacity:\s*0\s*;|visibility:\s*hidden)/g)].map((match) =>
				match[1].replace(/\/\*[\s\S]*?\*\//g, '').trim()
			);
			const leaving = ['#boot-fallback.boot-leaving', 'html.boot-landing .brand-name'];
			expect(hidden.filter((selector) => !leaving.includes(selector))).toEqual([]);
		});

		it(`${path} moves its waves, and only by transform`, () => {
			const frames = [...source.matchAll(/@keyframes [\w-]+\s*\{([\s\S]*?\})\s*\}/g)].map((match) => match[1]);
			expect(frames.length).toBeGreaterThan(0);
			for (const body of frames) {
				const properties = [...body.matchAll(/([\w-]+)\s*:/g)].map((match) => match[1]);
				expect(new Set(properties)).toEqual(new Set(['transform']));
			}
		});
	}
});
