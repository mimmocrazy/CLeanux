/**
 * Where a new version starts to differ from the installed one, counted in whole numbers: from
 * `50.9-1` to `50.10-1` the change is `10-1`, not `10` cut at a shared digit. Two equal
 * versions, or an unknown installed one, have nothing to point at, so all of it is returned
 * as the change.
 */
export function splitVersion(from: string | null | undefined, to: string): { same: string; changed: string } {
	if (!from || from === to) return { same: '', changed: to };
	let at = 0;
	while (at < from.length && at < to.length && from[at] === to[at]) at += 1;
	// Nothing after the shared part: the new one is the old one, shortened.
	if (at === to.length) at -= 1;
	while (at > 0 && /[0-9]/.test(to[at - 1]) && (/[0-9]/.test(to[at] ?? '') || /[0-9]/.test(from[at] ?? ''))) at -= 1;
	return { same: to.slice(0, at), changed: to.slice(at) };
}
