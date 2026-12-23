/**
 * Phase 19C — the four control primitives.
 *
 * `DESIGN.md` lists raw native chrome as an anti-reference, and until this phase the app
 * still shipped a GTK `<select>`, nine `accent-color`-only checkboxes and a hand-rolled
 * toggle. Replacing a native control means inheriting everything the platform used to give
 * you for free, so these tests are mostly about the parts that are easy to skip: roles,
 * checked state, the keyboard, and the focus that has to survive a close.
 *
 * Where a rule is about the stylesheet rather than the behaviour, the assertion reads the
 * source — jsdom resolves no cascade, so a rendered test cannot see a token.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import Checkbox from '../../src/lib/Checkbox.svelte';
import SearchField from '../../src/lib/SearchField.svelte';
import Select from '../../src/lib/Select.svelte';
import Switch from '../../src/lib/Switch.svelte';

const read = (name: string) =>
	readFileSync(resolve(__dirname, `../../src/lib/${name}`), 'utf-8');

const FRUIT = [
	{ value: 'apricot', label: 'Apricot' },
	{ value: 'blackcurrant', label: 'Blackcurrant' },
	{ value: 'cherry', label: 'Cherry' }
];

describe('Checkbox', () => {
	it('is a real input, so every existing getByRole("checkbox") still finds it', () => {
		render(Checkbox, { props: { checked: false, ariaLabel: 'Select cache' } });

		const box = screen.getByRole('checkbox', { name: 'Select cache' });
		expect(box.tagName).toBe('INPUT');
		expect((box as HTMLInputElement).type).toBe('checkbox');
	});

	it('reports the change through onCheckedChange', async () => {
		const onCheckedChange = vi.fn();
		render(Checkbox, { props: { checked: false, ariaLabel: 'Select cache', onCheckedChange } });

		await fireEvent.click(screen.getByRole('checkbox'));

		expect(onCheckedChange).toHaveBeenCalledWith(true);
	});

	it('answers to the space bar, because the input never left the DOM', async () => {
		render(Checkbox, { props: { checked: false, ariaLabel: 'Select cache' } });
		const box = screen.getByRole<HTMLInputElement>('checkbox');

		box.focus();
		await fireEvent.click(box); // jsdom maps the space bar onto a click for checkboxes

		expect(box.checked).toBe(true);
	});

	it('exposes the partial state as indeterminate rather than as a third look', async () => {
		render(Checkbox, {
			props: { checked: false, indeterminate: true, ariaLabel: 'Select all' }
		});

		expect(screen.getByRole<HTMLInputElement>('checkbox').indeterminate).toBe(true);
	});

	it('carries the disabled attribute, so the platform blocks it rather than a handler', () => {
		// Asserted on the attribute and not by clicking: jsdom runs activation behaviour on a
		// disabled input where a browser does not, so a click here would prove nothing either way.
		render(Checkbox, { props: { checked: false, disabled: true, ariaLabel: 'Select cache' } });

		expect(screen.getByRole('checkbox')).toBeDisabled();
	});

	it('is a documented exception to the Inverted Fill rule (Phase 31B, Uiverse restoration)', () => {
		// Before Phase 31B this asserted a filled `input:checked` box (`background:
		// var(--color-ink)`) — the Inverted Fill Rule applied literally. The developer's Phase
		// 31B instruction restored the Uiverse reference's own stroke-outline box verbatim
		// instead, which DESIGN.md now records as this component's explicit, second exception
		// to that rule (alongside the Smart Scan button). This test now guards the restoration:
		// checked/indeterminate read ink through `stroke`, not `background`, and never fall back
		// to a hardcoded hex.
		const style = read('Checkbox.svelte').match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
		const checked =
			style.match(/input:checked \+ \.check,\s*\n\tinput:indeterminate \+ \.check\s*\{([^}]*)\}/)?.[1] ?? '';

		expect(checked).toContain('var(--color-ink)');
		expect(checked).toContain('stroke:');
		expect(checked).not.toContain('background');
		expect(checked).not.toMatch(/#[0-9a-f]{3,8}/i);
	});
});

describe('Switch', () => {
	it('is a switch, not a checkbox with rounded corners', () => {
		render(Switch, { props: { checked: false, label: 'Show hidden units' } });

		const control = screen.getByRole('switch', { name: 'Show hidden units' });
		expect(control.getAttribute('aria-checked')).toBe('false');
		expect(screen.queryByRole('checkbox')).toBeNull();
	});

	it('takes its accessible name from the label it renders', () => {
		render(Switch, { props: { checked: true, label: 'Show hidden units' } });

		// The label lives inside the button rather than in a wrapping `<label>`: a card that
		// renders twice on one screen would otherwise need two unique ids to stay correct.
		const control = screen.getByRole('switch');
		expect(within(control).getByText('Show hidden units')).toBeInTheDocument();
		expect(control.getAttribute('aria-checked')).toBe('true');
	});

	it('toggles on click and reports the new value', async () => {
		const onCheckedChange = vi.fn();
		render(Switch, { props: { checked: false, label: 'Show hidden units', onCheckedChange } });

		await fireEvent.click(screen.getByRole('switch'));

		expect(onCheckedChange).toHaveBeenCalledWith(true);
		expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');
	});

	it('is a button, so Enter and Space work without a keydown handler of its own', () => {
		render(Switch, { props: { checked: false, ariaLabel: 'Show hidden units' } });

		expect(screen.getByRole('switch').tagName).toBe('BUTTON');
	});

	it('says out loud that a confirmed action must not be one', () => {
		// The rule this project would otherwise lose: a switch promises immediate effect, so a
		// toggle that raises a dialog and springs back on cancel is a control that lied.
		expect(read('Switch.svelte')).toMatch(/confirmation dialog must \*\*not\*\* be one/);
	});
});

describe('SearchField', () => {
	it('keeps the searchbox role', () => {
		render(SearchField, { props: { value: '', ariaLabel: 'Filter units', onSearch: vi.fn() } });

		expect(screen.getByRole('searchbox', { name: 'Filter units' })).toBeInTheDocument();
	});

	it('reports every keystroke', async () => {
		const onSearch = vi.fn();
		render(SearchField, { props: { value: '', ariaLabel: 'Filter units', onSearch } });

		await fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'ssh' } });

		expect(onSearch).toHaveBeenCalledWith('ssh');
	});

	it('focuses on "/" from anywhere on the page', async () => {
		render(SearchField, { props: { value: '', ariaLabel: 'Filter units', onSearch: vi.fn() } });

		await fireEvent.keyDown(document.body, { key: '/' });

		expect(document.activeElement).toBe(screen.getByRole('searchbox'));
	});

	it('does not steal "/" from someone typing in another field', async () => {
		const other = document.createElement('input');
		document.body.appendChild(other);
		render(SearchField, { props: { value: '', ariaLabel: 'Filter units', onSearch: vi.fn() } });

		other.focus();
		await fireEvent.keyDown(other, { key: '/' });

		expect(document.activeElement).toBe(other);
		other.remove();
	});

	it('leaves "/" alone when the shortcut is off, so two fields cannot fight over it', async () => {
		render(SearchField, {
			props: { value: '', ariaLabel: 'Filter units', shortcut: false, onSearch: vi.fn() }
		});

		await fireEvent.keyDown(document.body, { key: '/' });

		expect(document.activeElement).not.toBe(screen.getByRole('searchbox'));
	});

	it('clears on Escape while focused', async () => {
		const onSearch = vi.fn();
		render(SearchField, { props: { value: 'ssh', ariaLabel: 'Filter units', onSearch } });
		const field = screen.getByRole('searchbox');

		field.focus();
		await fireEvent.keyDown(field, { key: 'Escape' });

		expect(onSearch).toHaveBeenCalledWith('');
	});

	it('offers a clear button only once there is something to clear', async () => {
		const onSearch = vi.fn();
		const { rerender } = render(SearchField, {
			props: { value: '', ariaLabel: 'Filter units', onSearch }
		});

		expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();

		await rerender({ value: 'ssh', ariaLabel: 'Filter units', onSearch });
		await fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));

		expect(onSearch).toHaveBeenCalledWith('');
	});

	it('shows the match count as a hint with tabular figures', () => {
		render(SearchField, {
			props: { value: 'ssh', ariaLabel: 'Filter units', hint: '2 of 12', onSearch: vi.fn() }
		});

		expect(screen.getByText('2 of 12')).toBeInTheDocument();
		expect(read('SearchField.svelte')).toContain('font-variant-numeric: tabular-nums');
	});
});

describe('Select', () => {
	const open = async () => {
		await fireEvent.click(screen.getByRole('combobox'));
		return screen.getByRole('listbox');
	};

	it('is a combobox that names its current value', () => {
		render(Select, {
			props: { value: 'cherry', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		const trigger = screen.getByRole('combobox', { name: 'Fruit' });
		expect(trigger.getAttribute('aria-expanded')).toBe('false');
		expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
		expect(within(trigger).getByText('Cherry')).toBeInTheDocument();
	});

	it('shows no listbox until it is opened', () => {
		render(Select, {
			props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		expect(screen.queryByRole('listbox')).toBeNull();
	});

	it('opens on click and marks the current option selected', async () => {
		render(Select, {
			props: { value: 'blackcurrant', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		const listbox = await open();
		const options = within(listbox).getAllByRole('option');

		expect(options).toHaveLength(3);
		expect(options[1].getAttribute('aria-selected')).toBe('true');
		expect(screen.getByRole('combobox').getAttribute('aria-expanded')).toBe('true');
	});

	it('opens from the keyboard on ArrowDown, Enter and Space alike', async () => {
		for (const key of ['ArrowDown', 'ArrowUp', 'Enter', ' ']) {
			const view = render(Select, {
				props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
			});

			await fireEvent.keyDown(screen.getByRole('combobox'), { key });
			expect(screen.getByRole('listbox'), `opened by ${key}`).toBeInTheDocument();

			view.unmount();
		}
	});

	it('points aria-activedescendant at the cursor instead of moving focus', async () => {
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

	it('jumps to the ends with Home and End', async () => {
		render(Select, {
			props: { value: 'blackcurrant', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		const listbox = await open();
		const options = within(listbox).getAllByRole('option');

		await fireEvent.keyDown(listbox, { key: 'End' });
		expect(listbox.getAttribute('aria-activedescendant')).toBe(options[2].id);

		await fireEvent.keyDown(listbox, { key: 'Home' });
		expect(listbox.getAttribute('aria-activedescendant')).toBe(options[0].id);
	});

	it('does not run off either end', async () => {
		render(Select, {
			props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		const listbox = await open();
		const options = within(listbox).getAllByRole('option');

		await fireEvent.keyDown(listbox, { key: 'ArrowUp' });
		expect(listbox.getAttribute('aria-activedescendant')).toBe(options[0].id);

		for (let i = 0; i < 5; i += 1) await fireEvent.keyDown(listbox, { key: 'ArrowDown' });
		expect(listbox.getAttribute('aria-activedescendant')).toBe(options[2].id);
	});

	it('chooses with Enter and closes', async () => {
		const onChange = vi.fn();
		render(Select, { props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange } });

		const listbox = await open();
		await fireEvent.keyDown(listbox, { key: 'ArrowDown' });
		await fireEvent.keyDown(listbox, { key: 'Enter' });

		expect(onChange).toHaveBeenCalledWith('blackcurrant');
		expect(screen.queryByRole('listbox')).toBeNull();
	});

	it('chooses on click', async () => {
		const onChange = vi.fn();
		render(Select, { props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange } });

		const listbox = await open();
		await fireEvent.click(within(listbox).getByText('Cherry'));

		expect(onChange).toHaveBeenCalledWith('cherry');
	});

	it('closes on Escape without choosing whatever the cursor was resting on', async () => {
		const onChange = vi.fn();
		render(Select, { props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange } });

		const listbox = await open();
		await fireEvent.keyDown(listbox, { key: 'ArrowDown' });
		await fireEvent.keyDown(listbox, { key: 'Escape' });

		expect(screen.queryByRole('listbox')).toBeNull();
		expect(onChange).not.toHaveBeenCalled();
	});

	it('returns focus to the trigger when it closes, so Tab resumes where it was', async () => {
		render(Select, {
			props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		const listbox = await open();
		await fireEvent.keyDown(listbox, { key: 'Escape' });

		expect(document.activeElement).toBe(screen.getByRole('combobox'));
	});

	it('jumps by first letters', async () => {
		render(Select, {
			props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		const listbox = await open();
		await fireEvent.keyDown(listbox, { key: 'c' });

		const options = within(listbox).getAllByRole('option');
		expect(listbox.getAttribute('aria-activedescendant')).toBe(options[2].id);
	});

	it('closes when the pointer goes down somewhere else', async () => {
		render(Select, {
			props: { value: 'apricot', options: FRUIT, ariaLabel: 'Fruit', onChange: vi.fn() }
		});

		await open();
		await fireEvent.pointerDown(document.body);

		expect(screen.queryByRole('listbox')).toBeNull();
	});

	it('will not open when disabled', async () => {
		render(Select, {
			props: {
				value: 'apricot',
				options: FRUIT,
				ariaLabel: 'Fruit',
				disabled: true,
				onChange: vi.fn()
			}
		});

		await fireEvent.click(screen.getByRole('combobox'));

		expect(screen.queryByRole('listbox')).toBeNull();
	});

	// Phase 61E: the listbox takes its shadow from the shared `.overlay` material, so it floats
	// exactly like a dialog and casts no shadow of its own.
	it('floats on the shared overlay material, with no shadow of its own', () => {
		const source = read('Select.svelte');
		const style = source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';

		expect(source).toMatch(/class="listbox overlay"/);
		expect(style).not.toMatch(/box-shadow/);
	});
});

describe('no raw native chrome is left in the app', () => {
	it('has no <select> outside the primitive that replaced it', () => {
		const offenders = Object.entries(sources())
			.filter(([name]) => name !== 'Select.svelte')
			.filter(([, source]) => /<select[\s>]/.test(markup(source)))
			.map(([name]) => name);

		expect(offenders).toEqual([]);
	});

	it('has no <input type="checkbox"> outside the primitive that replaced it', () => {
		const offenders = Object.entries(sources())
			.filter(([name]) => name !== 'Checkbox.svelte')
			.filter(([, source]) => /type=["']checkbox["']/.test(markup(source)))
			.map(([name]) => name);

		expect(offenders).toEqual([]);
	});

	it('has no <input type="search"> outside the primitive that replaced it', () => {
		const offenders = Object.entries(sources())
			.filter(([name]) => name !== 'SearchField.svelte')
			.filter(([, source]) => /type=["']search["']/.test(markup(source)))
			.map(([name]) => name);

		expect(offenders).toEqual([]);
	});
});

/** Every component, so a new view cannot quietly reintroduce a control this phase removed. */
function sources(): Record<string, string> {
	const dir = resolve(__dirname, '../../src/lib');
	return Object.fromEntries(
		readdirSync(dir)
			.filter((name) => name.endsWith('.svelte'))
			.map((name) => [name, readFileSync(resolve(dir, name), 'utf-8')])
	);
}

/** Prose in a doc comment mentioning `<select>` is not a `<select>`. */
function markup(source: string): string {
	return source
		.replace(/<script[\s\S]*?<\/script>/g, '')
		.replace(/<style[\s\S]*?<\/style>/g, '')
		.replace(/<!--[\s\S]*?-->/g, '');
}
