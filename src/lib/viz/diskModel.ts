import { t } from '../i18n/index.svelte';
import type { CleanupReport, DiskEntry, DiskScan, Filesystem } from '../types';

/**
 * Phase 64 — what the slab on Home and in the Cleaner is made of.
 *
 * One rule: the parts of a disk add up to the disk. What is in use is split into folders only
 * when a scan of that same disk says how; until then it is one part called "In use". Nothing here
 * is estimated, and nothing is drawn that was not measured.
 */

/** A colour token: `--viz-<tone>` in `app.css`. */
export type Tone = 'home' | 'apps' | 'docker' | 'system' | 'cache' | 'trash' | 'packages';

export interface ModelPiece {
	/** `<group>:<path>`, the same id the Cleaner's rows select by. */
	id: string;
	label: string;
	bytes: number;
	tone: Tone;
	/** How much black the tone takes on (white below zero), so neighbours of one colour stay
	 *  tellable apart. */
	shade: number;
	/** The items folded into this piece, when it stands for more than one. */
	members?: string[];
}

export interface ModelBand {
	id: string;
	label: string;
	bytes: number;
	tone: Tone;
	pieces: ModelPiece[];
}

export interface DiskModel {
	total: number;
	used: number;
	available: number;
	bands: ModelBand[];
	/** Free space, then what the filesystem keeps back from everyone but root. */
	rest: { id: 'free' | 'reserved'; label: string; bytes: number }[];
	/** True once a disk scan has split what is in use. */
	measured: boolean;
}

/** The one slice a person can act on. */
export const FREED = 'freed';

export interface Sized {
	path: string;
	name: string;
	size_bytes: number;
}

export interface ItemGroup {
	key: string;
	tone: Tone;
	items: readonly Sized[];
}

/** One colour per group of the Cleaner, shared by the slab's pieces and the list's checkboxes. */
const GROUP_TONES: Record<string, Tone> = {
	cache: 'cache',
	trash: 'trash',
	apt_archives: 'packages',
	dnf_cache: 'packages',
	pacman_cache: 'packages',
	rust: 'trash',
	node: 'cache',
	python: 'packages',
	snap: 'trash',
	flatpak: 'packages',
	bigfiles: 'cache',
	volumes: 'trash',
	images: 'cache',
	build: 'packages'
};
export const toneOfGroup = (key: string): Tone => GROUP_TONES[key] ?? 'cache';

/** The Cleaner's own grouping of a cleanup report, in the order its list shows it. */
export function cleanupGroupsFor(report: CleanupReport | null): ItemGroup[] {
	if (report === null) return [];
	const group = (key: string, items: ItemGroup['items']): ItemGroup => ({ key, tone: toneOfGroup(key), items });
	return [
		group('cache', report.cache),
		group('trash', report.trash),
		group('apt_archives', report.apt_archives),
		group('dnf_cache', report.dnf_cache ?? []),
		group('pacman_cache', report.pacman_cache ?? [])
	];
}

/** Shades of one colour in an order that never puts two alike side by side. */
const SHADES = [0, 0.16, -0.14, 0.28, -0.24, 0.1];
const FREED_SHADE = 0.07;

/** More pieces than this and the slab would be hairlines; the rest is folded, never dropped. */
export const PIECE_LIMIT = 28;

/**
 * One piece per item, largest first inside each group. Past the limit the smallest items of a
 * group are folded into one piece that still names how many they are and still sums to the byte.
 */
export function piecesFor(groups: readonly ItemGroup[], limit = PIECE_LIMIT): ModelPiece[] {
	const sizes = groups.flatMap((g) => g.items.map((i) => i.size_bytes)).filter((n) => n > 0);
	const cut = sizes.length <= limit ? 0 : [...sizes].sort((a, b) => b - a)[limit - 1];
	let room = limit;
	return groups.flatMap((group) => {
		const items = group.items.filter((i) => i.size_bytes > 0).sort((a, b) => b.size_bytes - a.size_bytes);
		const own: Sized[] = [];
		const folded: Sized[] = [];
		for (const item of items) {
			if (item.size_bytes >= cut && room > 0) {
				own.push(item);
				room--;
			} else folded.push(item);
		}
		const pieces: ModelPiece[] = own.map((item, i) => ({
			id: `${group.key}:${item.path}`,
			label: item.name,
			bytes: item.size_bytes,
			tone: group.tone,
			shade: (i % 2) * FREED_SHADE
		}));
		if (folded.length > 0) {
			pieces.push({
				id: `${group.key}:…`,
				label: folded.length === 1 ? folded[0].name : t('{n} smaller items', { n: folded.length }),
				bytes: folded.reduce((s, i) => s + i.size_bytes, 0),
				tone: group.tone,
				shade: (pieces.length % 2) * FREED_SHADE,
				members: folded.map((i) => `${group.key}:${i.path}`)
			});
		}
		return pieces;
	});
}

/** What can be freed and nothing else, for a slab that is all slice. `null` when it is nothing. */
export function freedModelFor(groups: readonly ItemGroup[]): DiskModel | null {
	const pieces = piecesFor(groups);
	const bytes = pieces.reduce((sum, piece) => sum + piece.bytes, 0);
	if (bytes === 0) return null;
	return { total: bytes, used: bytes, available: 0, bands: [{ id: FREED, label: t('Can be freed'), bytes, tone: 'cache', pieces }], rest: [], measured: true };
}

const under = (path: string, folder: string) =>
	folder === '/' ? path.startsWith('/') : path === folder || path.startsWith(`${folder}/`);

/** The mount point a path lives on: the longest one that contains it. */
export function mountOf(path: string, filesystems: readonly Filesystem[]): string | null {
	let best: string | null = null;
	for (const { mount_point } of filesystems) {
		if (under(path, mount_point) && (best === null || mount_point.length > best.length)) best = mount_point;
	}
	return best;
}

/** What a top-level folder is called by people who do not think in paths. */
const FOLDER_NAMES: Record<string, string> = {
	get '/home'() { return t('Home folder'); },
	get '/usr'() { return t('Apps and system'); },
	get '/var'() { return t('App and system data'); },
	get '/opt'() { return t('Extra apps'); },
	get '/snap'() { return t('Snap apps'); },
	get '/root'() { return t('Root account'); },
	get '/boot'() { return t('Startup files'); },
	get '/tmp'() { return t('Temporary files'); },
	// Silverblue, Bluefin: the disk is `/var`, and the homes are in it.
	get '/var/home'() { return t('Home folder'); },
	get '/var/lib'() { return t('App and system data'); }
};
const FOLDER_TONES: Record<string, Tone> = { '/home': 'home', '/usr': 'apps', '/var': 'docker', '/var/home': 'home', '/var/lib': 'docker' };
const SPARE_TONES: Tone[] = ['home', 'apps', 'docker'];
/** Folders with a part of their own; everything after them shares one. */
export const FOLDER_LIMIT = 3;
/** What a folder is made of, at most this many pieces and one for the remainder. */
const INSIDE_LIMIT = 5;

/** What the largest folders hold, by the folder's path. */
export type Inside = ReadonlyMap<string, readonly DiskEntry[]>;

/** The folders the slab names, largest first. */
export const largestFolders = (scan: DiskScan): DiskEntry[] =>
	scan.level.children
		.filter((c) => !c.excluded_from_total && c.disk_bytes > 0)
		.sort((a, b) => b.disk_bytes - a.disk_bytes)
		.slice(0, FOLDER_LIMIT);

function usedBands(used: number, scan: DiskScan | null, mount: string, freed: readonly Sized[], filesystems: readonly Filesystem[], inside: Inside, removed: readonly Sized[]): ModelBand[] | null {
	if (scan === null || !scan.complete || mountOf(scan.summary.root, filesystems) !== mount) return null;
	// What can be freed is drawn on its own, so the folder it sits in must not count it twice. What
	// was deleted after the scan is not there at all; a cache that came back since is new, and the
	// scan never counted its new size.
	const deleted = new Set(removed.map((i) => i.path));
	const apart = [...removed, ...freed.filter((i) => !deleted.has(i.path))];
	const kept = (c: DiskEntry) =>
		Math.max(0, c.disk_bytes - apart.filter((i) => under(i.path, c.path)).reduce((s, i) => s + i.size_bytes, 0));
	const folders = largestFolders(scan)
		.map((c) => ({ path: c.path, label: FOLDER_NAMES[c.path] ?? c.name, bytes: kept(c) }))
		.filter((f) => f.bytes > 0);
	const named = folders.reduce((s, f) => s + f.bytes, 0);
	// A scan older than the disk's last big change can claim more than is in use now. Then it
	// describes another disk, and saying "In use" is the honest answer.
	if (folders.length === 0 || named > used) return null;
	const taken = new Set(folders.map((f) => FOLDER_TONES[f.path]).filter(Boolean));
	const spare = SPARE_TONES.filter((t) => !taken.has(t));
	const bands: ModelBand[] = folders.map((f) => {
		const tone = FOLDER_TONES[f.path] ?? spare.shift() ?? 'system';
		const whole = band(`used:${f.path}`, f.label, f.bytes, tone);
		const parts = (inside.get(f.path) ?? [])
			.filter((c) => !c.excluded_from_total)
			.map((c) => ({ id: `used:${c.path}`, label: c.name, bytes: kept(c) }))
			.filter((c) => c.bytes > 0)
			.sort((a, b) => b.bytes - a.bytes)
			.slice(0, INSIDE_LIMIT);
		const left = f.bytes - parts.reduce((s, c) => s + c.bytes, 0);
		// Parts that claim more than their folder are not its parts; the folder stays whole.
		if (parts.length < 2 || left < 0) return whole;
		if (left > 0) parts.push({ id: `used:${f.path}/…`, label: t('Other in {place}', { place: f.label }), bytes: left });
		return { ...whole, pieces: parts.map((c, i) => ({ ...c, tone, shade: SHADES[i % SHADES.length] })) };
	});
	if (used - named > 0) bands.push(band('used:rest', t('Everything else'), used - named, 'system'));
	return bands;
}

function band(id: string, label: string, bytes: number, tone: Tone): ModelBand {
	return { id, label, bytes, tone, pieces: [{ id, label, bytes, tone, shade: 0 }] };
}

/**
 * The disk as parts that add up to it. `groups` is what can be freed; items on another disk are
 * left out here, because this is a picture of one disk. `null` until the disk's size is known.
 */
export function diskModelFor(
	filesystem: Filesystem | null,
	filesystems: readonly Filesystem[],
	groups: readonly ItemGroup[],
	scan: DiskScan | null = null,
	onlyThisDisk = true,
	inside: Inside = new Map(),
	removed: readonly Sized[] = []
): DiskModel | null {
	const capacity = filesystem?.capacity ?? null;
	if (filesystem === null || capacity === null || capacity.total_bytes <= 0) return null;
	const mount = filesystem.mount_point;
	const here = onlyThisDisk
		? groups.map((g) => ({ ...g, items: g.items.filter((i) => mountOf(i.path, filesystems) === mount) }))
		: groups;
	const total = capacity.total_bytes;
	const all = piecesFor(here);
	const wanted = all.reduce((s, p) => s + p.bytes, 0);
	const used = Math.min(capacity.used_bytes, total);
	// Items measured moments after the disk was: never let them claim more than is in use.
	const squeeze = wanted > used ? used / wanted : 1;
	const pieces = squeeze === 1 ? all : all.map((p) => ({ ...p, bytes: p.bytes * squeeze }));
	const freed = wanted * squeeze;
	const split = usedBands(used - freed, scan, mount, here.flatMap((g) => g.items), filesystems, inside, removed);
	const bands = split ?? (used - freed > 0 ? [band('used', t('In use'), used - freed, 'home')] : []);
	if (pieces.length > 0) bands.push({ id: FREED, label: t('Can be freed'), bytes: freed, tone: 'cache', pieces });
	const available = Math.min(capacity.available_bytes, total - used);
	return {
		total,
		used,
		available,
		bands,
		rest: [
			{ id: 'free', label: t('Free'), bytes: available },
			{ id: 'reserved', label: t('Reserved for the system'), bytes: Math.max(0, total - used - available) }
		],
		measured: split !== null
	};
}
