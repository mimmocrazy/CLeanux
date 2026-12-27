import type { DiskEntry } from './types';
import { within } from './viz/mosaicModel';

/**
 * What ticking means in a tree. A ticked folder takes everything inside it, so a row under one is
 * chosen without being on the list: listing both would show, and add up, the same bytes twice.
 */

/** Rows as the list shows them: a folder comes before what is inside it. */
type Rows = readonly DiskEntry[];

/** The backend refuses a locked entry, so it is never offered. */
export function canPick(entry: DiskEntry): boolean {
	return !entry.locked;
}

/** The rows that go with a ticked folder above them. */
export function coveredBy(rows: Rows, picked: ReadonlySet<string>): Set<string> {
	const covered = new Set<string>();
	let top: string | null = null;
	for (const { path } of rows) {
		if (top !== null && within(path, top)) covered.add(path);
		else top = picked.has(path) ? path : null;
	}
	return covered;
}

/** `picked` with `path` ticked or unticked; ticking a folder absorbs the ticks inside it. */
export function togglePick(picked: ReadonlySet<string>, path: string): Set<string> {
	if (picked.has(path)) return new Set([...picked].filter((other) => other !== path));
	return new Set([...[...picked].filter((other) => !within(other, path)), path]);
}

/** Everything that can go, named by its topmost folders. */
export function pickAll(rows: Rows): Set<string> {
	const all = new Set<string>();
	let top: string | null = null;
	for (const entry of rows) {
		if (!canPick(entry) || (top !== null && within(entry.path, top))) continue;
		all.add((top = entry.path));
	}
	return all;
}
