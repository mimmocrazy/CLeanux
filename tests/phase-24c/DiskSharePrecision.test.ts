/**
 * Phase 24C — a folder using under 1% of its parent stops reading as empty.
 *
 * `shareOf()` used to round before the bar or the text ever saw the number, so a `.cache`
 * subfolder at 0.04% and an actually-empty folder both arrived as the same `0` — one honest,
 * one not, and nothing on screen told them apart. `formatShare()` now carries the distinction
 * through to the label (`"< 0.1%"`, `"0.4%"`), and the bar keeps a visible sliver for any share
 * that is more than nothing, while a genuine 0% stays a genuinely empty bar.
 */
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';

import DiskTree from '../../src/lib/DiskTree.svelte';
import { formatShare } from '../../src/lib/format';
import type { DiskEntry, DiskLevel } from '../../src/lib/types';

function entry(overrides: Partial<DiskEntry> = {}): DiskEntry {
	return {
		name: 'thing',
		path: '/home/tester/thing',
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

function level(children: DiskEntry[]): DiskLevel {
	return { entry: ROOT, children, breadcrumb: [ROOT] };
}

describe('formatShare()', () => {
	it('reserves plain "0%" for a genuinely empty share', () => {
		expect(formatShare(0)).toBe('0%');
	});

	it('gives a share too small for a decimal to say anything an elegant floor', () => {
		expect(formatShare(0.02)).toBe('< 0.1%');
		expect(formatShare(0.049)).toBe('< 0.1%');
	});

	it('gives a small-but-real share one decimal place', () => {
		expect(formatShare(0.05)).toBe('0.1%');
		expect(formatShare(0.4)).toBe('0.4%');
		expect(formatShare(0.9)).toBe('0.9%');
	});

	it('reverts to a plain whole number from 1% up', () => {
		expect(formatShare(1)).toBe('1%');
		expect(formatShare(29.4)).toBe('29%');
		expect(formatShare(100)).toBe('100%');
	});
});

describe('DiskTree renders a tiny nonzero share with a visible sliver', () => {
	it('keeps the bar visible and shows "< 0.1%" for a share under the decimal floor', () => {
		const { container: dom } = render(DiskTree, {
			props: {
				level: level([
					entry({ name: 'sliver', path: '/home/tester/sliver', disk_bytes: 40 }),
					entry({ name: 'rest', path: '/home/tester/rest', disk_bytes: 99_960 })
				]),
				complete: true,
				onOpen: () => {},
				onExpand: async () => [],
				onRequestDelete: () => {}
			}
		});

		const fill = dom.querySelector('.fill') as HTMLElement;
		expect(fill.classList.contains('nonzero')).toBe(true);

		const percent = dom.querySelector('.percent') as HTMLElement;
		expect(percent.textContent).toBe('< 0.1%');
	});

	it('shows one decimal place for a share between the floor and a full percent', () => {
		const { container: dom } = render(DiskTree, {
			props: {
				level: level([
					entry({ name: 'small', path: '/home/tester/small', disk_bytes: 400 }),
					entry({ name: 'rest', path: '/home/tester/rest', disk_bytes: 99_600 })
				]),
				complete: true,
				onOpen: () => {},
				onExpand: async () => [],
				onRequestDelete: () => {}
			}
		});

		const percent = dom.querySelector('.percent') as HTMLElement;
		expect(percent.textContent).toBe('0.4%');
	});

	it('omits the nonzero class and shows plain "0%" for an entry with nothing in it', () => {
		const { container: dom } = render(DiskTree, {
			props: {
				level: level([
					entry({ name: 'empty', path: '/home/tester/empty', disk_bytes: 0 }),
					entry({ name: 'rest', path: '/home/tester/rest', disk_bytes: 100 })
				]),
				complete: true,
				onOpen: () => {},
				onExpand: async () => [],
				onRequestDelete: () => {}
			}
		});

		const fill = dom.querySelector('.fill') as HTMLElement;
		expect(fill.classList.contains('nonzero')).toBe(false);

		const percent = dom.querySelector('.percent') as HTMLElement;
		expect(percent.textContent).toBe('0%');
	});

	it('rounds aria-valuenow to a clean integer independently of the display text', () => {
		const { container: dom } = render(DiskTree, {
			props: {
				level: level([
					entry({ name: 'sliver', path: '/home/tester/sliver', disk_bytes: 40 }),
					entry({ name: 'rest', path: '/home/tester/rest', disk_bytes: 99_960 })
				]),
				complete: true,
				onOpen: () => {},
				onExpand: async () => [],
				onRequestDelete: () => {}
			}
		});

		const bar = dom.querySelector('.bar') as HTMLElement;
		expect(bar.getAttribute('aria-valuenow')).toBe('0');
		expect(bar.getAttribute('aria-label')).toContain('< 0.1%');
	});
});
