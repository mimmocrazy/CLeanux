/**
 * Phase 64 — the installed applications as tiles, each as large as what it takes on disk.
 *
 * Pure: which tiles there are and what colour each one is. An application whose size nobody
 * reported has no tile, because a tile is a size; the table below the picture still lists it.
 */
import { t } from '../i18n/index.svelte';
import type { InstalledApp } from '../types';
import { apart, hashed } from './appTone';

/** Tone (`--viz-…` in `app.css`) and the hue it stands for. White text reads on every one. */
export const TILE_TONES = { rust: 18, ochre: 42, fern: 150, docker: 190, apps: 214, home: 250, plum: 318 } as const;
export type TileTone = keyof typeof TILE_TONES | 'system';

/** More tiles than this and the small ones are specks nobody can read or press. */
export const TILE_LIMIT = 32;
/** A tile below this share of the field is folded with the others like it. */
const SMALLEST_SHARE = 0.004;
export const REST = '…';

export interface AppTile {
	/** The application's id, or `REST` for the ones folded together. */
	id: string;
	name: string;
	icon: string | null;
	bytes: number;
	/** How many applications the tile stands for. */
	count: number;
}

/** Largest first; what is too small for a tile of its own is one tile that says how many. */
export function appTilesFor(apps: readonly InstalledApp[], limit = TILE_LIMIT): AppTile[] {
	const sized = apps
		.filter((app) => (app.size_bytes ?? 0) > 0)
		.map((app): AppTile => ({ id: app.id, name: app.name, icon: app.icon_data_uri, bytes: app.size_bytes!, count: 1 }))
		.sort((a, b) => b.bytes - a.bytes || a.id.localeCompare(b.id));
	const total = sized.reduce((sum, tile) => sum + tile.bytes, 0);
	const own = sized.filter((tile, i) => i < limit && tile.bytes / total >= SMALLEST_SHARE);
	const folded = sized.slice(own.length);
	// One application on its own is not "1 smaller": it keeps its name.
	if (folded.length < 2) return sized;
	const bytes = folded.reduce((sum, tile) => sum + tile.bytes, 0);
	return [...own, { id: REST, name: t('{n} smaller', { n: folded.length }), icon: null, bytes, count: folded.length }];
}

/** The tone nearest the icon's own colour. Without one, a tone that stays the application's. */
export function tileTone(id: string, hue: number | null | undefined): TileTone {
	if (id === REST) return 'system';
	const wanted = hue ?? hashed(id);
	let best: TileTone = 'system';
	let far = Infinity;
	for (const [tone, at] of Object.entries(TILE_TONES) as [TileTone, number][]) {
		if (apart(at, wanted) < far) [best, far] = [tone, apart(at, wanted)];
	}
	return best;
}
