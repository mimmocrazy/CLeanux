/**
 * Phase 31Q, item 3 — every master checkbox gets a standard "Select all" / "Deselect all" name.
 *
 * Every master-toggle `Checkbox` used to omit `ariaLabel`, so its accessible name fell back to
 * the wrapping `<label class="select-all">`'s visible text — the category heading ("Application
 * cache", "Snap", "Volumes nothing is using"…) rather than anything describing what the control
 * does. `Checkbox.svelte` already resolves an explicit `aria-label` over the wrapping label's
 * text, so each master checkbox below gets a dynamic `ariaLabel` built from its own existing
 * "are all selected" boolean — the same expression already driving its `checked` prop.
 *
 * These are static source-inspection assertions (this repo's established pattern for this class
 * of check, see `tests/phase-31p/ChevronDirection.test.ts`) rather than mounted-component
 * assertions: the point is that the prop is wired at all, and each file's own selection state is
 * exercised more directly by that file's own behavioural tests.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import CleanupView from '../../src/lib/CleanupView.svelte';

const SRC = resolve(__dirname, '../../src');

function read(name: string): string {
	return readFileSync(join(SRC, 'lib', name), 'utf8');
}

/** Every `<Checkbox ... />` block in source order, as raw text. */
function checkboxBlocks(source: string): string[] {
	return [...source.matchAll(/<Checkbox\b[\s\S]*?\/>/g)].map((match) => match[0]);
}

// Phase 64: a titled list draws its own master checkbox (`FoldGroup.svelte`), under the label the
// list hands it.
const MASTER_LABEL = /label: [^\n]*\? t\('Deselect all'\) : t\('Select all'\)/g;

it('FoldGroup names its checkbox with the label it was given', () => {
	const [master] = checkboxBlocks(read('FoldGroup.svelte'));
	expect(master).toMatch(/ariaLabel=\{pick\.label\}/);
});

describe('DiskTree: header master checkbox', () => {
	const source = read('DiskTree.svelte');

	it('renders the header pick cell as a <label>, not a bare <span>', () => {
		expect(source).toMatch(/<label\s+class="pick"\s+title=\{/);
	});

	it("the master Checkbox's ariaLabel toggles between Select all and Deselect all", () => {
		const [master] = checkboxBlocks(source);
		expect(master).toMatch(/ariaLabel=\{[\s\S]*\?\s*t\('Deselect all'\)\s*:\s*t\('Select all'\)\}/);
	});

	it('.headers .pick gets a pointer cursor', () => {
		const style = source.slice(source.indexOf('<style>'));
		const rule = style.match(/\.headers \.pick\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(rule).toMatch(/cursor:\s*pointer/);
	});
});

// Phase 61C: the Cleaner's four master checkboxes became one per group in a single grouped list
// (one `{#each}` block, so one `<Checkbox>` in source). The rule is unchanged — a master checkbox
// says what it does, not the heading beside it — and is now asserted on the mounted component.
describe('CleanupView: a master checkbox per group', () => {
	it('names each one Select all / Deselect all plus its group, flipping when it is used', async () => {
		render(CleanupView, {
			section: 'cache',
			report: {
				cache: [{ name: 'a', path: '/c/a', size_bytes: 1, original_path: null, deleted_at: null }],
				trash: [{ name: 't', path: '/t/t', size_bytes: 1, original_path: null, deleted_at: null }],
				apt_archives: []
			},
			loading: false,
			onScan: vi.fn(),
			onRequestDelete: vi.fn()
		});

		expect(screen.getByRole('checkbox', { name: 'Select all Trash' })).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select all Application cache' }));

		expect(screen.getByRole('checkbox', { name: 'Deselect all Application cache' })).toBeChecked();
		expect(screen.getByRole('checkbox', { name: 'Select all Trash' })).not.toBeChecked();
	});
});

describe('DpkgView: the Configs sub-tab master checkbox', () => {
	const source = read('DpkgView.svelte');

	// Phase 61C names the group in the label too ("Select all Removed but not purged"), so the
	// verb flips inside a template rather than as the whole expression.
	it('carries a dynamic Select all / Deselect all ariaLabel', () => {
		expect(source).toMatch(/label: all \? t\('Deselect all \{group\}', \{ group: TITLE \}\) : t\('Select all \{group\}', \{ group: TITLE \}\)/);
	});
});

// The Phase 64 follow-up drew every manager with one list, so the master checkbox is written once
// and its label rule holds for every group of every manager by construction.
describe('UpgradeList: the master checkbox of a group', () => {
	it('is written once and carries a dynamic Select all / Deselect all label', () => {
		expect(read('UpgradeList.svelte').match(MASTER_LABEL)).toHaveLength(1);
	});

	it.each(['AptUpdatesCard.svelte', 'DnfUpdatesCard.svelte', 'SnapUpdatesCard.svelte'])('%s has no checkbox of its own', (name) => {
		expect(read(name)).toMatch(/onToggleGroup=/);
		expect(checkboxBlocks(read(name))).toEqual([]);
	});
});

describe('DockerCleanupCard: two master checkboxes', () => {
	it('both (volumes, images) carry a dynamic Select all / Deselect all label', () => {
		expect(read('DockerCleanupCard.svelte').match(MASTER_LABEL)).toHaveLength(2);
	});

	it("the separate 'Select all safe' button is not a master checkbox", () => {
		// Phase 64: it sits beside the tabs, as the Cleaner's does.
		expect(readFileSync(join(process.cwd(), 'src/App.svelte'), 'utf8')).toMatch(/\{t\('Select all safe'\)\}\s*</);
	});
});

describe('FlatpakUpdatesCard: no master checkbox to fix', () => {
	it('has no Checkbox and no select-all label at all', () => {
		const source = read('FlatpakUpdatesCard.svelte');
		expect(source).not.toMatch(/<Checkbox/);
		expect(source).not.toMatch(/select-all/);
	});
});
