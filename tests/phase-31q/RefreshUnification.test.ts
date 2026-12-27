/**
 * Phase 31Q, item 4 — one Refresh button, one wording.
 *
 * `CleanupView.svelte`'s core toolbar carried its own raw `<button>` that never got migrated to
 * the shared `RefreshButton.svelte`; `AptUpdatesCard.svelte`'s call to `RefreshButton` overrode
 * the default label with "Refresh index". Both then used `RefreshButton`'s own default wording
 * (Phase 61D later moved the plain re-read to the page header; see below).
 * (Phase 61C moved the Cleaner's re-scan into the page header; see the note below.)
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');

function read(name: string): string {
	return readFileSync(join(SRC, 'lib', name), 'utf8');
}

// Phase 61C retired the CleanupView half: the Cleaner has no toolbar of its own any more. Its
// re-scan is the page header's refresh icon, one per sub-tab, pinned in
// `tests/phase-61c/Cleaner.test.ts` — the same single wording, moved one level up.

// Phase 61D reversed the wording, on purpose: the page header's Refresh is now the one plain
// re-read for every screen, so the card's button — which downloads apt's lists and asks to
// authenticate — says what it does instead of sharing the header's word.
describe('AptUpdatesCard: the index refresh is worded apart from the header Refresh', () => {
	const source = read('AptUpdatesCard.svelte');

	it('no longer renders the shared RefreshButton', () => {
		expect(source).not.toContain('RefreshButton');
	});

	// The Phase 64 follow-up moved it beside the sentence that says how old the index is.
	it('wires "Refresh index…" to refreshIndex, disabled while anything runs', () => {
		const view = read('UpdatesView.svelte');
		expect(view).toMatch(/const off = busy \|\| previewing \|\| loading;/);
		expect(view).toMatch(/action: \{ label: t\('Refresh index…'\), disabled: off, run: refreshIndex \}/);
	});
});
