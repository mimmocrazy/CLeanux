import type { DiskScanSummary } from './types';
import { formatBytes } from './format';

/**
 * What a finished walk measured, and what it could not — as sentences.
 *
 * Phase 18B compacted four paragraphs of caveat into pills, each with its sentence one click
 * away. Phase 61D sets the sentences at the foot of the page instead, always visible, in the
 * `FootnoteBand` every Spec Sheet screen uses: nothing to click, nothing to miss. **No caveat
 * was dropped on either trip.** A caveat appears only when its count is non-zero — an invented
 * caveat is as dishonest as a suppressed one — and the totals sentence is always first.
 */
export interface DiskCaveat {
	id: 'totals' | 'unreadable' | 'mounts' | 'hardlinks';
	text: string;
}

function plural(count: number, one: string, many: string): string {
	return count === 1 ? one : many;
}

export function diskCaveats(summary: DiskScanSummary): DiskCaveat[] {
	const out: DiskCaveat[] = [
		{
			id: 'totals',
			text:
				`${formatBytes(summary.disk_bytes)} on disk · ${formatBytes(summary.apparent_bytes)} ` +
				'apparent size. Deleting frees the first figure.'
		}
	];

	if (summary.unreadable_count > 0) {
		const n = summary.unreadable_count;
		const example = summary.unreadable_examples[0];
		out.push({
			id: 'unreadable',
			text:
				`${n} ${plural(n, 'folder', 'folders')} could not be read, so what ` +
				`${plural(n, 'it holds is', 'they hold is')} missing from these totals` +
				(example ? ` — for example ${example}.` : '.')
		});
	}

	if (summary.crossed_mounts_skipped.length > 0) {
		const n = summary.crossed_mounts_skipped.length;
		out.push({
			id: 'mounts',
			text:
				`${n} ${plural(n, 'folder is', 'folders are')} on another filesystem and ` +
				`${plural(n, 'was', 'were')} not counted: deleting there would free space on a ` +
				'different disk.'
		});
	}

	if (summary.hard_links_deduplicated > 0) {
		const n = summary.hard_links_deduplicated;
		out.push({
			id: 'hardlinks',
			text:
				`${n.toLocaleString()} ${plural(n, 'file has', 'files have')} more than one name and ` +
				`${plural(n, 'was', 'were')} counted once, where ${plural(n, 'it was', 'they were')} first found.`
		});
	}

	return out;
}
