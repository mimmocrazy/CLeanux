/**
 * Phase 23C — the two disk views stop being grey (or binary-red) and start reading an ordinal
 * ramp.
 *
 * Phase 24F moved the ramp itself: both components read `diskColor()`
 * (`src/lib/diskColor.ts`) rather than the shared `loadColor()`, so below the 85% alarm
 * boundary they now blend between the Disk tab's own `--metric-disk-ramp-start`/`-end` instead
 * of stepping through the green/amber/orange tiers every other percentage reader still uses.
 * `--load-critical` still owns the boundary itself, unchanged, on both components — this file
 * is rewritten in place to assert the new colour source rather than dropped, because every
 * structural distinction it pinned before is still true after the swap.
 *
 * The two components are still not asserted identically, because they still do not mean the
 * same thing by "percent". `FilesystemBars` reads how full a disk *is* — a reading against a
 * ceiling, so both its bar and its own figure take the tier, the same way the old binary rule
 * turned both red. `DiskTree` reads an entry's *share of its own folder* — a comparison between
 * siblings, not a reading of fullness — so only its bar takes the tier; the figure stays plain
 * ink, and a caption says once what the colour means instead of the number implying the same
 * claim `FilesystemBars` makes.
 *
 * A folder or mount at 0% is a real reading, not a missing one: `percentUsed()` and `shareOf()`
 * both return 0 for a real "nothing here" rather than `null`, so 0% must still render the
 * ramp's start colour rather than falling back to the neutral "no reading" colour that
 * `diskColor(null)` produces. That is what the 0% tests below check for.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import DiskTree from '../../src/lib/DiskTree.svelte';
import FilesystemBars from '../../src/lib/FilesystemBars.svelte';
import { diskColor } from '../../src/lib/diskColor';
import type { DiskEntry, DiskLevel, Filesystem } from '../../src/lib/types';

/** Strips `/* ... *\/` comments, so a doc comment explaining *why* a token was removed does not
 *  itself trip an assertion that the token is gone from the actual rules. */
function withoutComments(style: string): string {
	return style.replace(/\/\*[\s\S]*?\*\//g, '');
}

const BARS_SOURCE = readFileSync(join(process.cwd(), 'src/lib/FilesystemBars.svelte'), 'utf8');
const BARS_STYLE = withoutComments(BARS_SOURCE.slice(BARS_SOURCE.indexOf('<style>')));

const TREE_SOURCE = readFileSync(join(process.cwd(), 'src/lib/DiskTree.svelte'), 'utf8');
const TREE_STYLE = withoutComments(TREE_SOURCE.slice(TREE_SOURCE.indexOf('<style>')));

function filesystem(overrides: Partial<Filesystem> = {}): Filesystem {
	return {
		mount_point: '/',
		source: '/dev/nvme0n1p2',
		fs_type: 'ext4',
		capacity: {
			total_bytes: 500_000_000_000,
			available_bytes: 290_000_000_000,
			used_bytes: 210_000_000_000
		},
		medium_label: 'NVMe SSD',
		...overrides
	};
}

function entry(overrides: Partial<DiskEntry> = {}): DiskEntry {
	return {
		name: 'Downloads',
		path: '/home/tester/Downloads',
		kind: 'directory',
		disk_bytes: 4_000_000,
		apparent_bytes: 4_000_000,
		entry_count: 3,
		unreadable: false,
		hard_linked: false,
		excluded_from_total: false,
		child_count: 2,
		...overrides
	};
}

const ROOT = entry({ name: 'tester', path: '/home/tester', child_count: 1 });

function level(children: DiskEntry[], node: DiskEntry = ROOT): DiskLevel {
	return { entry: node, children, breadcrumb: [ROOT] };
}

describe('FilesystemBars reads diskColor()', () => {
	it('never reaches for --color-danger, the old .tight rule, or the shared loadColor()', () => {
		expect(BARS_STYLE).not.toContain('--color-danger');
		expect(BARS_STYLE).not.toContain('.tight');
		expect(BARS_SOURCE).not.toContain("from './load'");
	});

	it('colours both the bar fill and its figure by the same diskColor() reading', () => {
		const { container } = render(FilesystemBars, {
			filesystems: [filesystem({ capacity: { total_bytes: 100, available_bytes: 58, used_bytes: 42 } })]
		});

		const fill = container.querySelector('.fill') as HTMLElement;
		const percent = container.querySelector('.percent') as HTMLElement;

		expect(fill.style.background).toBe(diskColor(42));
		expect(percent.style.color).toBe(diskColor(42));
	});

	it('renders the ramp start colour, not a blank bar, for a mount reading 0% used', () => {
		const { container } = render(FilesystemBars, {
			filesystems: [filesystem({ capacity: { total_bytes: 100, available_bytes: 100, used_bytes: 0 } })]
		});

		const fill = container.querySelector('.fill') as HTMLElement;
		expect(fill.style.background).toBe(diskColor(0));
	});

	it('still shows no meter at all for a mount with no capacity reading', () => {
		const { container } = render(FilesystemBars, {
			filesystems: [filesystem({ capacity: null })]
		});

		expect(container.querySelectorAll('.fill')).toHaveLength(0);
	});
});

describe('DiskTree reads diskColor() for share of folder', () => {
	it('never reaches for --color-ink-muted or --color-danger on the fill', () => {
		const fillRule = TREE_STYLE.match(/\n\t\.fill \{([^}]*)\}/)?.[1] ?? '';
		expect(fillRule).not.toContain('--color-ink-muted');
		expect(fillRule).not.toContain('--color-danger');
	});

	it('keeps the ramp off a folder share: the bar and the percent are plain ink', () => {
		const { container } = render(DiskTree, {
			props: {
				level: level([
					entry({ name: 'big', path: '/home/tester/big', disk_bytes: 90 }),
					entry({ name: 'small', path: '/home/tester/small', disk_bytes: 10 })
				]),
				complete: true,
				onOpen: () => {},
				onExpand: async () => [],
				onRequestDelete: () => {}
			}
		});

		const fills = [...container.querySelectorAll('.fill')] as HTMLElement[];
		expect(fills).toHaveLength(2);
		// Phase 64: a folder that is 90% of its parent is not an emergency, so it is no longer
		// painted with the colours that mean a full disk. The width says the share.
		for (const fill of fills) expect(fill.style.background).toBe('');
		expect(fills.map((fill) => fill.style.width)).toEqual(['90%', '10%']);

		const percents = [...container.querySelectorAll('.percent')] as HTMLElement[];
		for (const percent of percents) {
			expect(percent.style.color).toBe('');
		}
	});

	it('gives a row the colour of its tile, so the list is the key to the picture', () => {
		const { container } = render(DiskTree, {
			props: {
				level: level([
					entry({ name: 'big', path: '/home/tester/big', disk_bytes: 90 }),
					entry({ name: 'small', path: '/home/tester/small', disk_bytes: 10 })
				]),
				complete: true,
				onOpen: () => {},
				onExpand: async () => [],
				onRequestDelete: () => {}
			}
		});

		const tones = [...container.querySelectorAll<HTMLElement>('li.row')].map((row) =>
			row.style.getPropertyValue('--check-fill')
		);
		expect(tones).toHaveLength(2);
		for (const tone of tones) expect(tone).toMatch(/^var\(--viz-[a-z0-9-]+\)$/);
		expect(new Set(tones).size).toBe(2);
	});


	it('shows no caption when the folder has nothing to explain', () => {
		render(DiskTree, {
			props: {
				level: level([]),
				complete: true,
				onOpen: () => {},
				onExpand: async () => [],
				onRequestDelete: () => {}
			}
		});

		expect(screen.queryByText(/Colour shows/)).toBeNull();
	});
});
