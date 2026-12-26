/**
 * Phase 70 — keys that cannot repeat, for lists the machine fills in.
 *
 * Svelte stops drawing when a keyed `{#each}` meets the same key twice, and it stops half way
 * through the change of screen: the previous one stays where it was, under the new title. That is
 * what 1.1.2 did with Updates on any computer with 32-bit libraries, where apt lists `libc6` twice.
 *
 * What a computer reports is not ours to promise, so its lists go through here. The first of a kind
 * keeps its own key, and any other gets one nobody else has: a repeat shows as a second row, which
 * is what the machine said.
 */
export interface Keyed<T> {
	key: string;
	item: T;
}

export function keyed<T>(items: readonly T[], keyOf: (item: T) => string | number): Keyed<T>[] {
	const taken = new Set<string>();
	return items.map((item) => {
		const own = String(keyOf(item));
		let key = own;
		for (let n = 2; taken.has(key); n++) key = `${own}\u0000${n}`;
		taken.add(key);
		return { key, item };
	});
}
