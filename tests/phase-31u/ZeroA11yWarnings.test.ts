/**
 * Phase 31U — zero terminal warnings.
 *
 * `svelte-check`/`vite-plugin-svelte` printed 44 a11y warnings on every dev-server start,
 * confirmed verbatim (file, rule code, source snippet) via `svelte-check --output
 * human-verbose` and a live one-shot `npm run tauri dev` run: three rule codes
 * (`a11y_click_events_have_key_events`, `a11y_no_static_element_interactions`,
 * `a11y_no_noninteractive_element_interactions`) on the `onclick`-bearing `.category-header`
 * divs, `.select-all` labels and `.header-actions` divs added across Phase 31S/31T's accordion
 * cards, 22 elements across 4 files. Every element now carries its own pair of targeted
 * `svelte-ignore` comments immediately above it (checked here), and `svelte.config.js` filters
 * the same three codes as a backstop so a future component that reintroduces the pattern
 * without its own inline ignore still leaves the terminal clean.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function read(path: string): string {
	return readFileSync(join(process.cwd(), path), 'utf8');
}

// Phase 61C: every accordion went with the restyle. The Cleaner's lists — CleanupView, DpkgView,
// FlatpakUnusedList, SnapRevisionsList — now hold only real controls in their group heads (a
// Checkbox, a button) and use `<label>` rows, so none needs a suppression, and none may regain one:
// an ignore there would mean an onclick had crept back onto a static element.
const CLEANER_LISTS = [
	'src/lib/CleanupView.svelte',
	'src/lib/DpkgView.svelte',
	'src/lib/FlatpakUnusedList.svelte',
	'src/lib/SnapRevisionsList.svelte'
];

describe('a11y warnings — the Cleaner needs no suppression', () => {
	it.each(CLEANER_LISTS)('%s carries no svelte-ignore comment', (path) => {
		expect(read(path)).not.toMatch(/svelte-ignore/);
	});

	it.each(CLEANER_LISTS)('%s has no onclick on a static element left to suppress', (path) => {
		expect(read(path)).not.toMatch(/<(?:div|span|li|section|header)\b[^>]*\sonclick=/);
	});
});

describe('svelte.config.js — onwarn backstop', () => {
	it('filters exactly the three a11y warning codes and lets everything else through', () => {
		const config = read('svelte.config.js');
		expect(config).toMatch(/onwarn\s*\(\s*warning\s*,\s*handler\s*\)/);
		expect(config).toMatch(/a11y_click_events_have_key_events/);
		expect(config).toMatch(/a11y_no_static_element_interactions/);
		expect(config).toMatch(/a11y_no_noninteractive_element_interactions/);
		// The backstop must still call through to the default handler for anything not
		// suppressed — a bare `return` for every warning would silence real errors too.
		expect(config).toMatch(/handler\(warning\)/);
	});
});
