import { readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guards against exactly the debt Phase 17C paid down: NavRail, cards, toasts and the
 * onboarding modal carrying `var(--color-accent)` / `var(--gradient-brand)` /
 * `var(--color-active)` in their own `<style>` block, outside the two sanctioned
 * "you are here" locations (the active nav item, a section's `<h1>`) plus the small, named
 * set of deliberate decorative exceptions below. A future edit reintroducing one of these
 * tokens into a component's `<style>` block fails here instead of silently reappearing as
 * brand-color bleed on a screen nowhere near the nav rail.
 *
 * Per-step onboarding tint (`WelcomeModal`'s `steps[].color` array and the inline
 * `style="--step-color: ..."` it feeds) is JavaScript, not CSS, and is invisible to this
 * scan — which is exactly right: that decoration was a deliberate keep, not part of the
 * cascade this audit polices.
 *
 * **Phase 19A shrank the allowlist from five entries to two**, and the three it removed were
 * removed from the components, not from the rule:
 *
 * - `InnerTabs` — the active tab is now a surface step and crisp ink. A second nav that
 *   tints itself competes with the rail for the same "you are here" job.
 * - `HomeView` — the three Smart Scan pillars shared one neutral treatment, retiring the
 *   named magenta/periwinkle/acid-lime carve-out along with `DESIGN.md`'s entry for it.
 * - `ToastProvider` — a success icon reads `--color-safe-text`. What a toast reports does
 *   not depend on which tab raised it, so neither should its colour.
 *
 * The rule itself did not move: section colour marks where you are in the navigation, and
 * `tests/phase-19a/tokens.test.ts` states the same thing from the other direction — that
 * `NavRail` is the only component permitted to read `--color-section-theme` at all.
 */

const SRC_DIR = resolve(__dirname, '../../src');
const TOKENS = ['color-accent', 'gradient-brand', 'color-active'] as const;

// file path relative to src/, and the token it is allowed to reference in its <style> block.
// Phase 61B: NavRail's entry is gone — the rewritten rail reads no cascade token at all, only
// `--color-section-theme` (see `tests/phase-61b/NavRail.test.ts`). Phase 61E: WelcomeModal's
// entry is gone too — its glyph is plain ink, with no ring and no per-step tint. The allowlist
// only shrinks, and is now empty.
const ALLOWED = new Set<string>([]);

function svelteFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			files.push(...svelteFiles(full));
		} else if (extname(full) === '.svelte') {
			files.push(full);
		}
	}
	return files;
}

function styleBlocks(source: string): string {
	return [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
}

const findings = new Set<string>();
for (const path of svelteFiles(SRC_DIR)) {
	const relFile = relative(SRC_DIR, path).replace(/\\/g, '/');
	const style = styleBlocks(readFileSync(path, 'utf-8'));
	for (const token of TOKENS) {
		if (style.includes(`--${token}`)) {
			findings.add(`${relFile}::${token}`);
		}
	}
}

describe('accent-cascade audit (Phase 17C)', () => {
	it('finds no accent-cascade token usage outside the allowlist', () => {
		const unexpected = [...findings].filter((key) => !ALLOWED.has(key));
		expect(unexpected).toEqual([]);
	});

	it('every allowlisted usage is still present (a stale entry must be removed)', () => {
		for (const key of ALLOWED) {
			expect(findings.has(key), key).toBe(true);
		}
	});
});
