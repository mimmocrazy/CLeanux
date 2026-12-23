/**
 * Phase 24G — `Select.svelte`'s listbox gets a real anchored open animation instead of an
 * instant cut, `transform-origin` tied to the trigger it hangs from (the apple-design skill's
 * spatial-consistency principle: animate from where the thing is tethered, not from its own
 * center).
 *
 * The behavioural half of this file is a regression check: opening, keyboard navigation and
 * the `aria-*` contract must survive the new `transition:scale` untouched, exactly as they did
 * before this phase (see `tests/phase-19c/controls.test.ts`, which this borrows its `open()`
 * helper and prop shape from). The motion itself is asserted source-level, per the file's own
 * documented, pre-existing limitation: none of the app's Svelte-transition-driven components
 * gate their transitions on `prefers-reduced-motion` (Phase 39C gave `tests/setup.ts` a
 * `window.matchMedia` stub, since jsdom ships none and Svelte's `MediaQuery` needs one, but it
 * reports "no match" for every query — so a reduced-motion branch would still never be taken
 * here), so `Select.svelte` follows that same precedent rather than introducing new, untested
 * JS-level gating under this fast pass — see `docs/phases/phase-24g.md`.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import Select from '../../src/lib/Select.svelte';

const SOURCE = readFileSync(resolve(__dirname, '../../src/lib/Select.svelte'), 'utf8');

const FRUIT = [
	{ value: 'apricot', label: 'Apricot' },
	{ value: 'blackcurrant', label: 'Blackcurrant' },
	{ value: 'cherry', label: 'Cherry' }
];

const open = async () => {
	await fireEvent.click(screen.getByRole('combobox'));
	return screen.getByRole('listbox');
};

describe('Select.svelte source: anchored open motion', () => {
	// Phase 27 replaced the direct `cubicOut` import from `svelte/easing` with `easeStandard` from
	// `src/lib/motion.ts` — a JS-callable match for the `--ease-standard` CSS token, so a Svelte
	// transition and a plain CSS `transition` use the same curve instead of two uncatalogued ones.
	it('imports scale and the shared easeStandard token for the new transition', () => {
		expect(SOURCE).toContain("import { scale } from 'svelte/transition';");
		expect(SOURCE).toContain("import { easeStandard } from './motion';");
	});

	it('the listbox materializes in place rather than cutting in', () => {
		expect(SOURCE).toMatch(
			/transition:scale=\{\{\s*duration:\s*140,\s*start:\s*0\.95,\s*easing:\s*easeStandard\s*\}\}/
		);
	});

	it('anchors the transition to the trigger, top-left, matching the listbox position', () => {
		const style = SOURCE.slice(SOURCE.indexOf('<style>'));
		const listboxRule = style.match(/\.listbox\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(listboxRule).toContain('transform-origin: top left');
	});
});

describe('Select.svelte behaviour: unchanged by the new transition', () => {
	it('still opens on click and marks the current option selected', async () => {
		render(Select, {
			props: { value: 'blackcurrant', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		const listbox = await open();
		const options = within(listbox).getAllByRole('option');

		expect(options).toHaveLength(3);
		expect(options[1].getAttribute('aria-selected')).toBe('true');
		expect(screen.getByRole('combobox').getAttribute('aria-expanded')).toBe('true');
	});

	it('still opens from the keyboard on ArrowDown', async () => {
		render(Select, {
			props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		await fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
		expect(screen.getByRole('listbox')).toBeInTheDocument();
	});

	it('still points aria-activedescendant at the cursor', async () => {
		render(Select, {
			props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		const listbox = await open();
		const first = within(listbox).getAllByRole('option')[0];
		expect(listbox.getAttribute('aria-activedescendant')).toBe(first.id);

		await fireEvent.keyDown(listbox, { key: 'ArrowDown' });
		const second = within(listbox).getAllByRole('option')[1];
		expect(listbox.getAttribute('aria-activedescendant')).toBe(second.id);
	});

	it('still shows no listbox until it is opened', () => {
		render(Select, {
			props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		expect(screen.queryByRole('listbox')).toBeNull();
	});
});
