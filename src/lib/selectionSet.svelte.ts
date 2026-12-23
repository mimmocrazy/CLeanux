/**
 * A keyed set of selected item ids, with the toggle/toggleAll/total/selectedTotal/clear
 * operations `CleanupView.svelte` needs once per section — core categories, developer-
 * environment ecosystems, leftover-app-data sources, large files — and, since Phase 34, every
 * other hand-rolled tri-state selection in the app (package lists, update lists, Docker
 * resources, the disk tree). Extracted because that shape was hand-rolled many times over,
 * each copy maintained separately whenever one of them needed a fix.
 *
 * `.svelte.ts`, not `.ts`: `sets` is Svelte 5 `$state`, and only a `*.svelte.ts`/`*.svelte.js`
 * module gets its runes compiled (see `stores/scans.svelte.ts` for the existing precedent).
 *
 * `K` is the section's own key type (`CoreCategory`, `'rust' | 'node' | 'python'`,
 * `LeftoverSource`, or a synthetic single key for a section with no real one) — every method
 * below takes it explicitly rather than the class assuming a fixed set of keys, since each
 * caller's own sections differ.
 *
 * `Item` carries no shape requirement: unlike the class's original `{ path, size_bytes }`
 * bound, callers pass `idOf`/`sizeOf` accessors so the same class fits an item keyed by `path`
 * and sized in bytes (`CleanupItem`), one keyed by `name` with a display-string size
 * (`SnapUpdate`), or one with no size at all (Docker's live `Container` — `sizeOf` defaults to
 * `() => 0` so a caller with nothing to sum can simply omit it).
 */

export class KeyedSelection<K extends string, Item> {
	sets = $state<Record<K, Set<string>>>({} as Record<K, Set<string>>);

	constructor(
		keys: K[],
		private idOf: (item: Item) => string,
		private sizeOf: (item: Item) => number = () => 0
	) {
		this.sets = Object.fromEntries(keys.map((key) => [key, new Set<string>()])) as Record<
			K,
			Set<string>
		>;
	}

	/** Adds or removes one id from `key`'s selection. */
	toggle(key: K, id: string): void {
		const next = new Set(this.sets[key]);
		if (next.has(id)) {
			next.delete(id);
		} else {
			next.add(id);
		}
		this.sets = { ...this.sets, [key]: next };
	}

	/**
	 * Selects every item in `items`, or deselects exactly those if all of them are already
	 * selected — leaving any other id already selected under `key` untouched.
	 *
	 * `items` need not be everything `key` holds: `AptUpdatesCard`'s three groups (ready,
	 * phased, held back) share one `'all'` key, and toggling one group's "select all" must not
	 * disturb a selection already made in a different group. Checking/adding/removing only the
	 * ids in `items` — rather than replacing the whole set — is what makes that safe; for a
	 * caller whose `items` *is* the entirety of `key` (`CleanupView`'s four sections, one key
	 * each), the two behave identically.
	 */
	toggleAll(key: K, items: Item[]): void {
		const ids = items.map(this.idOf);
		const allSelected = ids.length > 0 && ids.every((id) => this.sets[key].has(id));
		const next = new Set(this.sets[key]);
		if (allSelected) {
			for (const id of ids) next.delete(id);
		} else {
			for (const id of ids) next.add(id);
		}
		this.sets = { ...this.sets, [key]: next };
	}

	/** The combined size of every item passed in, regardless of selection. */
	total(items: Item[]): number {
		return items.reduce((sum, item) => sum + this.sizeOf(item), 0);
	}

	/** The combined size of only the items in `items` that `key` currently has selected. */
	selectedTotal(key: K, items: Item[]): number {
		return items
			.filter((item) => this.sets[key].has(this.idOf(item)))
			.reduce((sum, item) => sum + this.sizeOf(item), 0);
	}

	/**
	 * Forgets every id under `key` that `items` no longer holds.
	 *
	 * A list is read again after each action, and what was upgraded or removed is gone from it.
	 * Its tick must go too: the bar would count a row nobody can see, and a package that comes
	 * back weeks later with another update would come back already chosen.
	 */
	keepOnly(key: K, items: Item[]): void {
		const current = this.sets[key];
		if (current.size === 0) return;
		const kept = new Set(items.map(this.idOf).filter((id) => current.has(id)));
		if (kept.size < current.size) this.sets = { ...this.sets, [key]: kept };
	}

	/** Empties `key`'s selection — after its items are deleted, or when a scan starts over. */
	clear(key: K): void {
		this.sets = { ...this.sets, [key]: new Set() };
	}
}
