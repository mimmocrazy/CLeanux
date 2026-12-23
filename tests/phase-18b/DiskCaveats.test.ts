/**
 * Phase 18B — the caveats that replaced four loose paragraphs.
 *
 * The compaction is the whole risk. Four sentences of technical caveat became four pills, and
 * a pill that dropped the sentence behind it would turn a transparency feature into a number
 * with no meaning. So what is pinned here is not the layout: it is that every caveat still
 * appears when its count is non-zero, that each one still says what it said before, and that a
 * caveat never appears for a count of zero — an invented caveat being just as dishonest as a
 * suppressed one.
 *
 * Phase 61D: `DiskSummaryCard` and its pills are gone. The same sentences are set, always
 * visible, in the Disk page's footnotes, from `diskCaveats()` — so these truths are pinned on
 * that function, and on the page in `tests/phase-8/DiskView.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { diskCaveats } from '../../src/lib/diskCaveats';
import type { DiskScanSummary } from '../../src/lib/types';

function summary(overrides: Partial<DiskScanSummary> = {}): DiskScanSummary {
	return {
		root: '/home/tester',
		disk_bytes: 8_900_000,
		apparent_bytes: 9_400_000,
		entries_seen: 120,
		unreadable_count: 0,
		unreadable_examples: [],
		hard_links_deduplicated: 0,
		crossed_mounts_skipped: [],
		cancelled: false,
		...overrides
	};
}

const text = (s: DiskScanSummary, id: string) => diskCaveats(s).find((caveat) => caveat.id === id)?.text;

describe('the totals line', () => {
	it('keeps disk usage and apparent size as two different numbers', () => {
		// 8_900_000 and 9_400_000 bytes, formatted on 1024 units as the rest of the app does.
		const line = text(summary(), 'totals')!;
		expect(line).toContain('on disk');
		expect(line).toContain('8.5 MB');
		expect(line).toContain('9.0 MB');
		expect(line).toContain('Deleting frees the first figure');
	});

	it('is the only note when the walk had nothing to qualify', () => {
		expect(diskCaveats(summary()).map((caveat) => caveat.id)).toEqual(['totals']);
	});
});

describe('each caveat appears only when it happened', () => {
	it('adds no unreadable note when nothing was unreadable', () => {
		expect(text(summary({ hard_links_deduplicated: 2 }), 'unreadable')).toBeUndefined();
	});

	it('adds no cross-filesystem note when nothing was skipped', () => {
		expect(text(summary({ unreadable_count: 1 }), 'mounts')).toBeUndefined();
	});

	it('adds no hard-link note when nothing was deduplicated', () => {
		expect(text(summary({ unreadable_count: 1 }), 'hardlinks')).toBeUndefined();
	});

	it('lists every note, totals first, when every caveat applies', () => {
		const ids = diskCaveats(
			summary({
				unreadable_count: 3,
				unreadable_examples: ['/home/tester/.gvfs'],
				crossed_mounts_skipped: ['/home/tester/backup'],
				hard_links_deduplicated: 4
			})
		).map((caveat) => caveat.id);
		expect(ids).toEqual(['totals', 'unreadable', 'mounts', 'hardlinks']);
	});
});

describe('each caveat still says what it said before', () => {
	it('explains that an unreadable folder makes the total an undercount, and names one', () => {
		const note = text(summary({ unreadable_count: 3, unreadable_examples: ['/home/tester/.gvfs'] }), 'unreadable')!;
		expect(note).toMatch(/3 folders could not be read/);
		expect(note).toContain('missing from these totals');
		expect(note).toContain('/home/tester/.gvfs');
	});

	it('explains that deleting on another filesystem frees space somewhere else', () => {
		const note = text(summary({ crossed_mounts_skipped: ['/home/tester/backup'] }), 'mounts')!;
		expect(note).toContain('would free space on a different disk');
		expect(note).toContain('on another filesystem');
	});

	it('explains that a multiply-named file was counted where it was first found', () => {
		const note = text(summary({ hard_links_deduplicated: 4 }), 'hardlinks')!;
		expect(note).toMatch(/4 files have more than one name/);
		expect(note).toContain('counted once');
	});

	it('reads singular when there is exactly one of something', () => {
		const note = text(summary({ unreadable_count: 1, unreadable_examples: ['/proc/1/fd'] }), 'unreadable')!;
		expect(note).toMatch(/1 folder could not be read, so what it holds is missing/);
	});

	it('still explains itself when the walk reported a count but no example path', () => {
		const note = text(summary({ unreadable_count: 2, unreadable_examples: [] }), 'unreadable')!;
		expect(note).toMatch(/2 folders could not be read/);
		expect(note).toContain('missing from these totals.');
		expect(note).not.toContain('for example');
	});
});
