/**
 * Phase 34, item 9 — `KeyedSelection` drops its `{ path, size_bytes }` bound in favor of
 * explicit `idOf`/`sizeOf` accessors, so it fits items keyed by something other than `path`
 * (`name`, `id`) and items with no numeric size at all. This file covers exactly the two things
 * that changed: the accessor generalization itself, and `toggleAll`'s new "only touch the ids
 * in `items`" semantics, which is what makes it safe to call on a subset of a shared key
 * (`AptUpdatesCard`'s three groups sharing one `'all'` key).
 *
 * `tests/phase-31l/selectionSet.test.ts` still covers the class's original path/size_bytes
 * shape and is updated for the new mandatory constructor args, not replaced — this file adds
 * the new behavior rather than duplicating what that one already proves.
 */
import { describe, expect, it } from 'vitest';
import { KeyedSelection } from '../../src/lib/selectionSet.svelte';

type Key = 'all';

describe('an item with no path/size_bytes shape at all', () => {
	interface Container {
		id: string;
	}

	function containers(...ids: string[]): Container[] {
		return ids.map((id) => ({ id }));
	}

	it('is keyed by the id accessor, not by a `.path` field', () => {
		const selection = new KeyedSelection<Key, Container>(['all'], (c) => c.id);

		selection.toggle('all', 'abc123');

		expect(selection.sets.all.has('abc123')).toBe(true);
	});

	it('defaults an omitted sizeOf to zero rather than throwing', () => {
		const selection = new KeyedSelection<Key, Container>(['all'], (c) => c.id);

		expect(selection.total(containers('a', 'b', 'c'))).toBe(0);
		selection.toggleAll('all', containers('a', 'b'));
		expect(selection.selectedTotal('all', containers('a', 'b'))).toBe(0);
	});
});

describe('an item keyed by name with a non-numeric display size', () => {
	interface Upgrade {
		name: string;
		size: string;
	}

	it('selects and sums using the accessors, ignoring the string size field', () => {
		const selection = new KeyedSelection<Key, Upgrade>(
			['all'],
			(u) => u.name,
			() => 0
		);
		const upgrades: Upgrade[] = [
			{ name: 'curl', size: '1.2 MB' },
			{ name: 'git', size: '4.5 MB' }
		];

		selection.toggle('all', 'curl');

		expect(selection.sets.all).toEqual(new Set(['curl']));
		expect(selection.total(upgrades)).toBe(0);
	});
});

describe('toggleAll on a subset of a shared key', () => {
	interface Upgrade {
		name: string;
	}

	function upgrade(name: string): Upgrade {
		return { name };
	}

	it('selecting one group does not disturb a selection already made in another group', () => {
		const selection = new KeyedSelection<Key, Upgrade>(['all'], (u) => u.name);
		const ready = [upgrade('curl'), upgrade('git')];
		const phased = [upgrade('firefox')];

		// A phased-group selection exists before the ready group's "select all" is used.
		selection.toggle('all', 'firefox');

		selection.toggleAll('all', ready);

		expect(selection.sets.all).toEqual(new Set(['firefox', 'curl', 'git']));

		// Toggling the ready group off again must not touch the untouched phased selection.
		selection.toggleAll('all', ready);

		expect(selection.sets.all).toEqual(new Set(['firefox']));
		expect(selection.sets.all.has('curl')).toBe(false);
		expect(selection.sets.all.has('git')).toBe(false);

		// The phased group's own subset is unaffected by anything done to `ready` above.
		expect(selection.selectedTotal('all', phased)).toBe(0);
		expect(selection.sets.all.has('firefox')).toBe(true);
	});

	it('is only "all selected" when every id in the given subset is selected, not the whole key', () => {
		const selection = new KeyedSelection<Key, Upgrade>(['all'], (u) => u.name);
		const group = [upgrade('curl'), upgrade('git')];

		selection.toggle('all', 'curl');
		// Only one of the two group members is selected — the group is not "fully selected" yet.
		selection.toggleAll('all', group);

		expect(selection.sets.all).toEqual(new Set(['curl', 'git']));
	});
});
