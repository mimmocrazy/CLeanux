/**
 * Phase 64 — a list that is read again every two seconds keeps its order while somebody is on it.
 *
 * Ranked by CPU, rows trade places all the time; the one under the pointer must not become another
 * one between aiming at "Quit" and pressing it. Figures keep changing, places do not, until the
 * pointer leaves. Asking for a different sort is not noise, so it applies at once.
 */
export function heldOrder<T>(keyOf: (item: T) => string | number): (sorted: T[], hold: boolean, sort: string) => T[] {
	let by = '';
	let places = new Map<string | number, number>();
	return (sorted, hold, sort) => {
		if (hold && sort === by && places.size > 0) {
			const place = (item: T) => places.get(keyOf(item)) ?? places.size;
			// The sort is stable: what has just appeared goes to the end, in its own order.
			return [...sorted].sort((a, b) => place(a) - place(b));
		}
		by = sort;
		places = new Map(sorted.map((item, i) => [keyOf(item), i]));
		return sorted;
	};
}
