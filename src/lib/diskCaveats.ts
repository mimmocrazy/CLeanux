import { t, tn } from './i18n/index.svelte';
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


export function diskCaveats(summary: DiskScanSummary): DiskCaveat[] {
	const out: DiskCaveat[] = [
		{
			id: 'totals',
			text: t('{disk} on disk · {apparent} apparent size. Deleting frees the first figure.', {
				disk: formatBytes(summary.disk_bytes),
				apparent: formatBytes(summary.apparent_bytes)
			})
		}
	];

	if (summary.unreadable_count > 0) {
		const n = summary.unreadable_count;
		const example = summary.unreadable_examples[0];
		out.push({
			id: 'unreadable',
			text: example
				? tn(
						n,
						'{n} folder could not be read, so what it holds is missing from these totals — for example {example}.',
						'{n} folders could not be read, so what they hold is missing from these totals — for example {example}.',
						{ example }
					)
				: tn(
						n,
						'{n} folder could not be read, so what it holds is missing from these totals.',
						'{n} folders could not be read, so what they hold is missing from these totals.'
					)
		});
	}

	if (summary.crossed_mounts_skipped.length > 0) {
		const n = summary.crossed_mounts_skipped.length;
		out.push({
			id: 'mounts',
			text: tn(
				n,
				'{n} folder is on another filesystem and was not counted: deleting there would free space on a different disk.',
				'{n} folders are on another filesystem and were not counted: deleting there would free space on a different disk.'
			)
		});
	}

	if (summary.hard_links_deduplicated > 0) {
		const n = summary.hard_links_deduplicated;
		out.push({
			id: 'hardlinks',
			text: tn(
				n,
				'{n} file has more than one name and was counted once, where it was first found.',
				'{n} files have more than one name and were counted once, where they were first found.'
			)
		});
	}

	return out;
}
