/** Phase 70: the three small pieces that keep a screen standing and light. */
import { fireEvent, render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import AppIcon from '../../src/lib/AppIcon.svelte';
import Select from '../../src/lib/Select.svelte';
import { keyed } from '../../src/lib/keyed';
import { paceOf } from '../../src/lib/viz/flow';

describe('keys that cannot repeat', () => {
	it('keeps every item, in order, each under a key of its own', () => {
		const rows = keyed(['a', 'b', 'a', 'a', 'b'], (each) => each);
		expect(rows.map(({ item }) => item)).toEqual(['a', 'b', 'a', 'a', 'b']);
		expect(new Set(rows.map(({ key }) => key)).size).toBe(5);
	});

	it('leaves the key of the first alone, so a refresh does not redraw it', () => {
		expect(keyed([3, 4, 3], (each) => each).map(({ key }) => key).slice(0, 2)).toEqual(['3', '4']);
	});

	it('is not fooled by an item already named like a second one', () => {
		const rows = keyed(['a', 'a\u00002', 'a'], (each) => each);
		expect(new Set(rows.map(({ key }) => key)).size).toBe(3);
	});
});

describe('the pace of the stream', () => {
	it('is one step per pixel, within what the eye and the processor can take', () => {
		expect(paceOf(200, 10_000)).toBe(50);
		expect(paceOf(-200, 10_000)).toBe(50);
		expect(paceOf(5000, 10_000)).toBe(33);
		expect(paceOf(3, 10_000)).toBe(100);
		expect(paceOf(0, 10_000)).toBe(100);
	});
});

describe('an icon that cannot be read', () => {
	it('gives way to the initial, and a new picture gets its chance', async () => {
		const { container, rerender } = render(AppIcon, { src: 'data:image/png;base64,AAAA', name: 'Byobu' });
		await fireEvent.error(container.querySelector('img')!);
		expect(container.querySelector('img')).toBeNull();
		expect(container.textContent?.trim()).toBe('B');

		await rerender({ src: 'data:image/png;base64,BBBB', name: 'Byobu' });
		expect(container.querySelector('img')).not.toBeNull();
	});
});

describe('a disk mounted twice in the same place', () => {
	it('does not break the list it is chosen from', async () => {
		const options = [
			{ value: '/', label: '/' },
			{ value: '/mnt', label: '/mnt (sdb1)' },
			{ value: '/mnt', label: '/mnt (sdc1)' }
		];
		const { getByRole, getAllByRole } = render(Select, { value: '/', options, ariaLabel: 'Disk', onChange: () => {} });
		await fireEvent.click(getByRole('combobox'));
		expect(getAllByRole('option')).toHaveLength(3);
	});
});

describe('the fonts', () => {
	it('name one family each, since every other name is a search through the whole system', () => {
		const css = readFileSync(join(__dirname, '../../src/app.css'), 'utf8');
		for (const [, stack] of css.matchAll(/--font-(?:display|body|data):\s*([^;]+);/g)) {
			expect(stack.split(',')).toHaveLength(2);
		}
		expect([...css.matchAll(/--font-(?:display|body|data):/g)]).toHaveLength(3);
	});
});
