import { tn } from '../i18n/index.svelte';
import type { DiskEntry, DiskLevel } from '../types';

/**
 * Phase 64 — what the mosaic in Disk usage is made of: one folder as a field, each thing in it a
 * tile, and each folder among them already showing what *it* holds.
 *
 * A scene keeps the biggest entries and folds the rest into one tile, by the same rule at both
 * depths. That is what lets the camera move into a folder: the parts seen inside a tile are laid
 * out exactly like the tiles they become once the folder fills the field.
 */

/** The hues a level hands out, biggest entry first. White labels sit on all of them. */
export const MOSAIC_TONES = ['home', 'apps', 'docker', 'plum', 'rust'] as const;
export type MosaicTone = (typeof MOSAIC_TONES)[number] | 'system';

/** The parts of a disk that already have a colour on Home keep it here. */
const KNOWN: Record<string, MosaicTone> = { '/home': 'home', '/usr': 'apps', '/var': 'docker' };

/** Tiles in a scene, and parts in a tile, before "smaller items" takes over. */
export const TILE_LIMIT = 12;
/** Id of the tile that stands for everything too small to have its own. Never a path. */
export const SMALLER = 'smaller';

/** Fraction of black, in an order that never puts two alike side by side. White stays readable. */
const SHADES = [0, 0.16, 0.07, 0.26, 0.12, 0.21];

export interface MosaicPart {
	id: string;
	label: string;
	bytes: number;
	shade: number;
}

export interface MosaicTile extends MosaicPart {
	tone: MosaicTone;
	/** A folder with something in it: pressing it opens it. */
	openable: boolean;
}

export interface MosaicScene {
	path: string;
	bytes: number;
	tiles: MosaicTile[];
}

/** What counts toward a folder's total: a mount or a second hard link is listed, not summed. */
const counted = (entries: readonly DiskEntry[]) =>
	entries.filter((entry) => entry.disk_bytes > 0 && !entry.excluded_from_total).sort((a, b) => b.disk_bytes - a.disk_bytes);

/** Each entry's colour, the same in the field and in the list. Past the fifth, grey. */
export function tonesOf(entries: readonly DiskEntry[]): Map<string, MosaicTone> {
	const tones = new Map<string, MosaicTone>();
	const sorted = counted(entries);
	const taken = new Set<MosaicTone>();
	for (const { path } of sorted) {
		if (KNOWN[path]) {
			tones.set(path, KNOWN[path]);
			taken.add(KNOWN[path]);
		}
	}
	const free = MOSAIC_TONES.filter((tone) => !taken.has(tone));
	for (const { path } of sorted) if (!tones.has(path)) tones.set(path, free.shift() ?? 'system');
	return tones;
}

function split(entries: readonly DiskEntry[], hiddenBytes: number, hiddenCount: number) {
	const sorted = counted(entries);
	const shown = sorted.slice(0, TILE_LIMIT);
	const folded = sorted.slice(TILE_LIMIT);
	const bytes = folded.reduce((sum, entry) => sum + entry.disk_bytes, 0) + hiddenBytes;
	const count = folded.length + hiddenCount;
	return { shown, rest: bytes > 0 ? { bytes, label: tn(count, '{n} smaller item', '{n} smaller items') } : null };
}

/** A folder with something in it. */
export function isOpenable(entry: DiskEntry): boolean {
	return entry.kind === 'directory' && entry.child_count > 0;
}

/** The parts of one folder, as they show inside its tile. */
export function partsOf(level: DiskLevel): MosaicPart[] {
	const { shown, rest } = split(level.children, level.hidden?.disk_bytes ?? 0, level.hidden?.count ?? 0);
	const parts: MosaicPart[] = shown.map((entry, i) => ({
		id: entry.path,
		label: entry.name,
		bytes: entry.disk_bytes,
		shade: SHADES[i % SHADES.length]
	}));
	if (rest) parts.push({ id: SMALLER, label: rest.label, bytes: rest.bytes, shade: 0.34 });
	return parts;
}

export function sceneOf(level: DiskLevel): MosaicScene {
	const tones = tonesOf(level.children);
	const openable = new Set(level.children.filter(isOpenable).map((e) => e.path));
	const tiles = partsOf(level).map((part, i) => {
		const tone = tones.get(part.id) ?? 'system';
		// Grey entries sit side by side at the small end, so only they need shades to tell apart.
		const shade = part.id === SMALLER ? 0.3 : tone === 'system' ? SHADES[i % SHADES.length] : 0;
		return { ...part, tone, shade, openable: openable.has(part.id) };
	});
	return { path: level.entry.path, bytes: tiles.reduce((sum, tile) => sum + tile.bytes, 0), tiles };
}

/** Whether `path` is `folder` or sits somewhere under it, by path segment. */
export function within(path: string, folder: string): boolean {
	return path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);
}

/** The tile of `scene` that holds `path`, for the camera to move into or out of. */
export function tileHolding(scene: MosaicScene, path: string): MosaicTile | null {
	if (path === scene.path || !within(path, scene.path)) return null;
	return (
		scene.tiles.find((tile) => tile.id !== SMALLER && within(path, tile.id)) ??
		scene.tiles.find((tile) => tile.id === SMALLER) ??
		null
	);
}

/**
 * Where the camera looks at `z` of the way into a tile: `[start, span]` along one axis, both as a
 * fraction of the field. Even in log space, so a tiny folder opens at the same pace as a big one.
 */
export function cameraAt(at: number, size: number, z: number): [number, number] {
	const f = Math.max(size, 0.02);
	if (f > 0.999) return [0, 1];
	const span = Math.exp(Math.log(f) * z);
	return [(at * (1 - span)) / (1 - f), span];
}
