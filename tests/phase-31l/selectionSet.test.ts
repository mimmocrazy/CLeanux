/**
 * Phase 31L — `KeyedSelection`, extracted out of `CleanupView.svelte`'s four hand-rolled
 * selection blocks.
 *
 * Direct import, no `render()` — safe for a `$state`-holding class per the precedent
 * `tests/phase-23a/AutoScan.test.ts` already sets for `stores/scans.svelte.ts`.
 */
import { describe, expect, it } from 'vitest';
import { KeyedSelection } from '../../src/lib/selectionSet.svelte';

interface Item {
	path: string;
	size_bytes: number;
}

type Key = 'a' | 'b';

function items(...paths: string[]): Item[] {
	return paths.map((path, index) => ({ path, size_bytes: (index + 1) * 10 }));
}

describe('constructor', () => {
	it('seeds every key to its own empty set', () => {
		const selection = new KeyedSelection<Key, Item>(
			['a', 'b'],
			(item) => item.path,
			(item) => item.size_bytes
		);

		expect(selection.sets.a.size).toBe(0);
		expect(selection.sets.b.size).toBe(0);
		expect(selection.sets.a).not.toBe(selection.sets.b);
	});
});

describe('toggle', () => {
	it('adds an unselected path and removes a selected one', () => {
		const selection = new KeyedSelection<Key, Item>(
			['a', 'b'],
			(item) => item.path,
			(item) => item.size_bytes
		);

		selection.toggle('a', '/x');
		expect(selection.sets.a.has('/x')).toBe(true);

		selection.toggle('a', '/x');
		expect(selection.sets.a.has('/x')).toBe(false);
	});

	it('leaves other keys, including their Set identity, untouched', () => {
		const selection = new KeyedSelection<Key, Item>(
			['a', 'b'],
			(item) => item.path,
			(item) => item.size_bytes
		);
		const bBefore = selection.sets.b;

		selection.toggle('a', '/x');

		expect(selection.sets.b).toBe(bBefore);
		expect(selection.sets.b.size).toBe(0);
	});
});

describe('toggleAll', () => {
	it('selects every item when not all are selected', () => {
		const selection = new KeyedSelection<Key, Item>(
			['a'],
			(item) => item.path,
			(item) => item.size_bytes
		);
		const list = items('/x', '/y', '/z');

		selection.toggleAll('a', list);

		expect(selection.sets.a).toEqual(new Set(['/x', '/y', '/z']));
	});

	it('clears the selection when every item is already selected', () => {
		const selection = new KeyedSelection<Key, Item>(
			['a'],
			(item) => item.path,
			(item) => item.size_bytes
		);
		const list = items('/x', '/y');
		selection.toggleAll('a', list);

		selection.toggleAll('a', list);

		expect(selection.sets.a.size).toBe(0);
	});

	it('is a no-op — stays empty — for an empty item list', () => {
		const selection = new KeyedSelection<Key, Item>(
			['a'],
			(item) => item.path,
			(item) => item.size_bytes
		);

		selection.toggleAll('a', []);

		expect(selection.sets.a.size).toBe(0);
	});
});

describe('total', () => {
	it('sums size_bytes across every item, regardless of selection', () => {
		const selection = new KeyedSelection<Key, Item>(
			['a'],
			(item) => item.path,
			(item) => item.size_bytes
		);

		expect(selection.total(items('/x', '/y', '/z'))).toBe(10 + 20 + 30);
	});
});

describe('selectedTotal', () => {
	it('sums only the items currently selected for that key', () => {
		const selection = new KeyedSelection<Key, Item>(
			['a'],
			(item) => item.path,
			(item) => item.size_bytes
		);
		const list = items('/x', '/y', '/z');
		selection.toggle('a', '/x');
		selection.toggle('a', '/z');

		expect(selection.selectedTotal('a', list)).toBe(10 + 30);
	});

	it('ignores a selected path that is no longer present in the current items', () => {
		const selection = new KeyedSelection<Key, Item>(
			['a'],
			(item) => item.path,
			(item) => item.size_bytes
		);
		selection.toggle('a', '/gone');

		expect(selection.selectedTotal('a', items('/x'))).toBe(0);
	});
});

describe('clear', () => {
	it('empties exactly the given key, leaving the other untouched', () => {
		const selection = new KeyedSelection<Key, Item>(
			['a', 'b'],
			(item) => item.path,
			(item) => item.size_bytes
		);
		selection.toggle('a', '/x');
		selection.toggle('b', '/y');

		selection.clear('a');

		expect(selection.sets.a.size).toBe(0);
		expect(selection.sets.b.has('/y')).toBe(true);
	});
});
