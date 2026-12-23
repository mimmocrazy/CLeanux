/**
 * Phase 61A — a ratchet on literal design values in component styles.
 *
 * Before Phase 61 the token scale existed and was ignored: 313 literal font-sizes in 33
 * distinct values, hex colours, ad-hoc radii and durations scattered through `<style>` blocks.
 * Enforcing zero on day one would fail on all of them, so this is a per-file ratchet instead:
 * `literal-baseline.json` records each file's count, a file may never go above it, and a file
 * that goes *below* it fails too until the baseline is lowered — so every cleanup is locked in
 * and the number only ever moves one way. Phase 61H closes with every count at zero.
 *
 * Counted inside `<style>` only (markup is out of scope): a `font-size` not read from a token;
 * a hex, rgb() or hsl() colour; a `border-radius` not read from a token (0 and 50% are
 * geometry, not design values); a duration in `transition`/`animation`. `app.css` is the token
 * sheet itself and is not counted.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT, stripComments } from './tokenSheet';

function walk(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) walk(path, out);
		else if (path.endsWith('.svelte')) out.push(path);
	}
	return out;
}

function countLiterals(style: string): number {
	const css = stripComments(style);
	let count = 0;
	for (const m of css.matchAll(/font-size\s*:\s*([^;}]+)/g)) if (!/var\(|inherit/.test(m[1])) count += 1;
	count += (css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).length;
	count += (css.match(/\b(rgba?|hsla?)\(/g) ?? []).length;
	for (const m of css.matchAll(/border(?:-[a-z]+)*-radius\s*:\s*([^;}]+)/g)) {
		if (!/var\(|inherit/.test(m[1]) && !/^\s*(0|50%)\s*$/.test(m[1])) count += 1;
	}
	for (const m of css.matchAll(/(?:transition|animation)(?:-[a-z]+)?\s*:\s*([^;}]+)/g)) {
		count += (m[1].replace(/var\([^)]*\)/g, '').match(/(^|[\s,])\d*\.?\d+m?s\b/g) ?? []).length;
	}
	return count;
}

const baseline = JSON.parse(readFileSync(join(ROOT, 'tests/phase-61a/literal-baseline.json'), 'utf8')) as Record<
	string,
	number
>;
const current = Object.fromEntries(
	walk(join(ROOT, 'src')).map((file) => {
		const source = readFileSync(file, 'utf8');
		const style = source.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? '';
		return [relative(ROOT, file), countLiterals(style)];
	})
);

describe('literal design values in component styles only ever go down', () => {
	it('the counter sees a known case', () => {
		expect(countLiterals('a { font-size: 13px; color: #fff; border-radius: 3px; transition: opacity 120ms; }')).toBe(4);
		expect(countLiterals('a { font-size: var(--text-sm); border-radius: 50%; transition: opacity var(--motion-fast); }')).toBe(0);
	});

	it.each(Object.keys(current))('%s', (file) => {
		const now = current[file];
		const allowed = baseline[file] ?? 0;
		expect(now, `${file}: ${now} literals, baseline allows ${allowed} — use tokens`).toBeLessThanOrEqual(allowed);
		expect(now, `${file}: down to ${now} from ${allowed} — lower literal-baseline.json to lock it in`).toBe(allowed);
	});

	it('the baseline names no file that no longer exists', () => {
		const gone = Object.keys(baseline).filter((file) => !(file in current));
		expect(gone).toEqual([]);
	});
});
