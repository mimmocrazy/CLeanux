/**
 * Phase 31V — radius-token hygiene sweep, alongside the Ports Badge/accordion fixes.
 *
 * A rendered test cannot see a CSS custom property jsdom never resolves, so — same approach as
 * `tests/phase-24e/DesignTokens.test.ts` and `tests/phase-19d/tables.test.ts` — these read the
 * stylesheet source directly. Two kinds of fix here: `PortsView.svelte`'s `.unavailable` notice
 * moved from `--radius-md` to `--radius-lg` to match its neighbours (`IdentifyBanner`'s
 * `.banner.surface`, `SocketList`'s `.table`); and `IdentifyBanner.svelte`/`SnapUpdatesCard.svelte`/
 * `FlatpakUpdatesCard.svelte`/`AptUpdatesCard.svelte` swapped a hardcoded `border-radius: 8px`
 * literal for `var(--radius-md)`, the token that literal always meant.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const LIB = join(process.cwd(), 'src/lib');

function source(name: string): string {
	return readFileSync(join(LIB, name), 'utf8');
}

/** Just the stylesheet, so prose in a doc comment is never mistaken for a declaration. */
function styles(name: string): string {
	return source(name).match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';
}

describe('Phase 31V radius-token hygiene', () => {
	// Phase 61D: the notice is the shared StatusCallout now, so PortsView draws no box of its own.
	it('PortsView draws its unavailable notice with the shared StatusCallout, not a private box', () => {
		expect(source('PortsView.svelte')).toContain('<StatusCallout');
		expect(styles('PortsView.svelte')).not.toMatch(/border-radius/);
	});

	const LITERAL_TO_TOKEN = [
		'IdentifyBanner.svelte',
		'SnapUpdatesCard.svelte',
		'FlatpakUpdatesCard.svelte',
		'AptUpdatesCard.svelte'
	];

	it.each(LITERAL_TO_TOKEN)('%s no longer hardcodes border-radius: 8px', (name) => {
		expect(styles(name)).not.toContain('border-radius: 8px');
	});

	// Phase 61D: IdentifyBanner became a StatusCallout, and the Updates cards became unboxed
	// ruled rows, so none of them draws a card radius any more. Any radius left (the security
	// pill) must still come from the scale.
	it.each(LITERAL_TO_TOKEN.filter((name) => name !== 'IdentifyBanner.svelte'))('%s takes every radius it still draws from a token', (name) => {
		for (const [, value] of styles(name).matchAll(/border-radius:\s*([^;]+);/g)) {
			expect(value).toMatch(/^(inherit|var\(--radius-[a-z]+\))$/);
		}
	});
});
