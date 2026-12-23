import { invoke } from '@tauri-apps/api/core';
import type { DiskEntry, DiskLevel, DiskScan } from '../types';
import { largestFolders, type Inside, type Sized } from '../viz/diskModel';

/** Asked for per folder: enough for the pieces the slab draws, whatever is freed out of them. */
const CHILDREN = 12;
/** Above this share, one folder *is* its parent (`/home` and the only account in it). */
const SAME_FOLDER = 0.9;
const DEPTH = 2;

/**
 * Phase 64 — the last disk scan this session, for the slab on Home and in the Cleaner.
 *
 * `read` asks for the scan the backend still holds in memory (`last_disk_scan`) and for what its
 * largest folders hold; it never starts one. Walking a home folder takes tens of seconds, and
 * nobody asked for that by opening Home. Until a person has scanned on Disk usage the slab says
 * "In use" and leaves it there.
 */
class DiskShape {
	scan = $state.raw<DiskScan | null>(null);
	inside = $state.raw<Inside>(new Map());
	/** Deleted in the Cleaner since that scan, which still counts it. */
	removed = $state.raw<readonly Sized[]>([]);
	#turn = 0;

	async read(): Promise<void> {
		const turn = ++this.#turn;
		let scan: DiskScan | null = null;
		let inside: Inside = new Map();
		try {
			scan = (await invoke<DiskScan | null>('last_disk_scan')) ?? null;
			if (scan?.complete) {
				const folders = largestFolders(scan);
				inside = new Map(await Promise.all(folders.map(async (f) => [f.path, await contentsOf(f)] as const)));
			}
		} catch {
			// Only the split of what is in use is lost; the totals come from the mount table.
			scan = null;
		}
		if (turn !== this.#turn) return;
		this.scan = scan;
		this.inside = inside;
	}

	/** Only what the backend confirmed. The first size stays: it is the one the scan counted. */
	forget(items: readonly Sized[]) {
		const known = new Set(this.removed.map(({ path }) => path));
		this.removed = [...this.removed, ...items.filter(({ path }) => !known.has(path))];
	}

	/** A walk has finished. What was gone before it started is not in its sizes any more. */
	scanned(goneBefore: readonly Sized[]) {
		this.removed = this.removed.filter((item) => !goneBefore.includes(item));
	}

	reset() {
		this.removed = [];
		this.#turn++;
		this.scan = null;
		this.inside = new Map();
	}
}

/** What a folder holds, stepping through a folder that is all there is in its parent. */
async function contentsOf(folder: DiskEntry): Promise<DiskEntry[]> {
	let children: DiskEntry[] = [];
	let at = folder;
	for (let depth = 0; depth < DEPTH; depth++) {
		try {
			children = (await invoke<DiskLevel | null>('disk_children', { path: at.path, limit: CHILDREN }))?.children ?? children;
		} catch {
			// The folder is drawn whole: less detail, and still its measured size.
			return children;
		}
		const main = children.find((c) => c.kind === 'directory' && c.disk_bytes > at.disk_bytes * SAME_FOLDER);
		if (!main) break;
		at = main;
	}
	return children;
}

export const diskShape = new DiskShape();
