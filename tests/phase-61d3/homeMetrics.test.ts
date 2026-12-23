/**
 * Phase 61D.3 — the pure helpers behind the Right now cards, and the width attachment their
 * charts measure themselves with.
 *
 * Every label here is derived from what was actually read: a chart's span from the samples it
 * holds and the interval they were taken at, the busiest core from cores that reported, the
 * memory bar from `/proc/meminfo` figures that add up to the total by construction.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	busiestCoreFor,
	coreColumnsFor,
	historySpanLabel,
	intervalLabel,
	memoryCompositionFor
} from '../../src/lib/homeMetrics';
import { measureWidth } from '../../src/lib/measureWidth';

describe('historySpanLabel', () => {
	it('says nothing below two samples: one reading spans no time', () => {
		expect(historySpanLabel(0, 5000)).toBeNull();
		expect(historySpanLabel(1, 5000)).toBeNull();
	});

	it('measures the gaps between readings, not the readings: 12 at 5 s span 55 s', () => {
		expect(historySpanLabel(12, 5000)).toBe('55 s ago');
		expect(historySpanLabel(2, 1000)).toBe('1 s ago');
	});

	it('follows the interval the readings were taken at, not a fixed 60 s', () => {
		expect(historySpanLabel(40, 1000)).toBe('39 s ago');
		expect(historySpanLabel(40, 2000)).toBe('78 s ago');
	});

	it('switches to minutes from two minutes on', () => {
		expect(historySpanLabel(40, 5000)).toBe('3 min ago');
		expect(historySpanLabel(25, 5000)).toBe('2 min ago');
	});

	it('counts readings while paused, since there is no interval to multiply by', () => {
		expect(historySpanLabel(7, 0)).toBe('7 readings ago');
	});
});

describe('intervalLabel', () => {
	it.each([
		[1000, '1 s'],
		[1500, '1.5 s'],
		[5000, '5 s'],
		[60_000, '1 min'],
		[90_000, '1.5 min']
	])('%i ms reads "%s"', (ms, label) => {
		expect(intervalLabel(ms)).toBe(label);
	});

	it('reads "Paused" with no interval', () => {
		expect(intervalLabel(0)).toBe('Paused');
	});
});

describe('coreColumnsFor', () => {
	it('gives each core its own column up to 24', () => {
		expect(coreColumnsFor(1)).toBe(1);
		expect(coreColumnsFor(8)).toBe(8);
		expect(coreColumnsFor(24)).toBe(24);
	});

	it('folds onto two rows past 24, rounding up so no core is dropped', () => {
		expect(coreColumnsFor(32)).toBe(16);
		expect(coreColumnsFor(64)).toBe(32);
		expect(coreColumnsFor(25)).toBe(13);
	});

	it('keeps one column when no core was counted', () => {
		expect(coreColumnsFor(0)).toBe(1);
	});
});

describe('busiestCoreFor', () => {
	it('picks the highest reading', () => {
		expect(busiestCoreFor([12, 80, 33])).toBe(80);
	});

	it('ignores cores with no reading instead of counting them as idle', () => {
		expect(busiestCoreFor([null, 4, null])).toBe(4);
	});

	it('is null when no core reported, never 0', () => {
		expect(busiestCoreFor([])).toBeNull();
		expect(busiestCoreFor([null, null])).toBeNull();
	});
});

describe('memoryCompositionFor', () => {
	it('splits the total into in use, cache freed on demand, and free', () => {
		// 16 GB total, 9.5 GB available, 1.9 GB free.
		const parts = memoryCompositionFor(16_000_000, 9_500_000, 1_900_000);
		expect(parts).toEqual({ usedKb: 6_500_000, cacheKb: 7_600_000, freeKb: 1_900_000, totalKb: 16_000_000 });
	});

	it('adds up to the total by construction', () => {
		const parts = memoryCompositionFor(8_000_000, 3_000_000, 500_000)!;
		expect(parts.usedKb + parts.cacheKb + parts.freeKb).toBe(parts.totalKb);
	});

	it('takes in use as total − available, the figure the card headlines', () => {
		expect(memoryCompositionFor(8_000_000, 3_000_000, 500_000)?.usedKb).toBe(5_000_000);
	});

	it('clamps the cache at zero on a torn read where free exceeds available', () => {
		const parts = memoryCompositionFor(8_000_000, 1_000_000, 1_200_000)!;
		expect(parts.cacheKb).toBe(0);
		expect(parts.usedKb + parts.cacheKb + parts.freeKb).toBe(parts.totalKb);
	});

	it('is null without a total, rather than a bar of nothing', () => {
		expect(memoryCompositionFor(0, 0, 0)).toBeNull();
	});
});

describe('measureWidth', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('stands down where ResizeObserver does not exist, so the chart keeps its nominal width', () => {
		vi.stubGlobal('ResizeObserver', undefined);
		const onWidth = vi.fn();
		const cleanup = measureWidth(onWidth)(document.createElement('div'));
		expect(cleanup).toBeUndefined();
		expect(onWidth).not.toHaveBeenCalled();
	});

	it('reports the content width as it changes, and disconnects on teardown', () => {
		let callback: ResizeObserverCallback = () => {};
		const disconnect = vi.fn();
		const observe = vi.fn();
		vi.stubGlobal(
			'ResizeObserver',
			class {
				constructor(cb: ResizeObserverCallback) {
					callback = cb;
				}
				observe = observe;
				disconnect = disconnect;
			}
		);

		const node = document.createElement('div');
		const onWidth = vi.fn();
		const cleanup = measureWidth(onWidth)(node);
		expect(observe).toHaveBeenCalledWith(node);

		callback([{ contentRect: { width: 312 } } as ResizeObserverEntry], {} as ResizeObserver);
		expect(onWidth).toHaveBeenCalledWith(312);

		(cleanup as () => void)();
		expect(disconnect).toHaveBeenCalled();
	});
});
