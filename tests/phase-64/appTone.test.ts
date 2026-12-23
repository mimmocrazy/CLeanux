/** Phase 64 — an application's colour comes from its own icon and does not change under you. */
import { describe, expect, it } from 'vitest';
import type { InstalledApp } from '../../src/lib/types';
import { REST, appTilesFor, tileTone } from '../../src/lib/viz/appMosaic';
import { APP_TONES, apart, assignTones, dominantHue, hashed } from '../../src/lib/viz/appTone';

const pixels = (...colors: [number, number, number, number][]) => colors.flat();

describe('the colour of an icon', () => {
	it('is the one most of its coloured pixels share', () => {
		const hue = dominantHue(pixels([255, 100, 0, 255], [250, 110, 10, 255], [255, 255, 255, 255], [0, 0, 255, 255]));
		expect(apart(hue!, 24)).toBeLessThan(15);
	});

	it('is nothing for a grey or an empty picture', () => {
		expect(dominantHue(pixels([90, 90, 90, 255], [255, 255, 255, 255]))).toBeNull();
		expect(dominantHue(pixels([255, 0, 0, 0]))).toBeNull();
		expect(dominantHue([])).toBeNull();
	});

	it('measures distance around the wheel', () => {
		expect(apart(350, 10)).toBe(20);
		expect(hashed('firefox')).toBe(hashed('firefox'));
	});
});

describe('handing out the tones', () => {
	it('gives each icon its nearest tone, the closest match first', () => {
		const tones = assignTones(['blueish', 'violet'], new Map([['blueish', 240], ['violet', 258]]));
		expect(tones.get('violet')).toBe('violet');
		expect(tones.get('blueish')).toBe('blue');
	});

	it('uses each tone once while there are enough', () => {
		const keys = Object.keys(APP_TONES).map((_, i) => `app${i}`);
		const tones = assignTones(keys, new Map(keys.map((key) => [key, 217])));
		expect(new Set(tones.values()).size).toBe(keys.length);
	});

	it('never changes a tone already given', () => {
		const before = new Map([['a', 'pink' as const]]);
		const tones = assignTones(['a', 'b'], new Map([['a', 24], ['b', 340]]), before);
		expect(tones.get('a')).toBe('pink');
		expect(tones.get('b')).not.toBe('pink');
	});

	it('lets a real colour choose before a made-up one', () => {
		const key = 'no-icon';
		const nearest = (Object.keys(APP_TONES) as (keyof typeof APP_TONES)[]).sort(
			(a, b) => apart(APP_TONES[a], hashed(key)) - apart(APP_TONES[b], hashed(key))
		)[0];
		const tones = assignTones([key, 'real'], new Map([[key, null], ['real', APP_TONES[nearest]]]));
		expect(tones.get('real')).toBe(nearest);
		expect(tones.get(key)).not.toBe(nearest);
	});
});

const installed = (id: string, size_bytes: number | null) => ({ id, name: id, icon_data_uri: null, size_bytes }) as InstalledApp;

describe('the tiles on Installed', () => {
	it('gives no tile to an application whose size nobody reported', () => {
		const tiles = appTilesFor([installed('a', 10), installed('b', null), installed('c', 0)]);
		expect(tiles.map((tile) => tile.id)).toEqual(['a']);
	});

	it('folds what is too small into one tile that says how many, and loses no bytes', () => {
		const apps = Array.from({ length: 50 }, (_, i) => installed(`a${i}`, 1000 - i));
		const tiles = appTilesFor(apps, 10);
		const rest = tiles.at(-1)!;
		expect(tiles).toHaveLength(11);
		expect(rest).toMatchObject({ id: REST, name: '40 smaller', count: 40 });
		expect(tiles.reduce((sum, tile) => sum + tile.bytes, 0)).toBe(apps.reduce((sum, a) => sum + a.size_bytes!, 0));
	});

	it('does not fold one application on its own', () => {
		expect(appTilesFor([installed('big', 1e9), installed('tiny', 1)]).map((tile) => tile.id)).toEqual(['big', 'tiny']);
	});

	it('takes the nearest tone, and grey only for the folded ones', () => {
		expect(tileTone('x', 216)).toBe('apps');
		expect(tileTone('x', 20)).toBe('rust');
		expect(tileTone('x', null)).toBe(tileTone('x', undefined));
		expect(tileTone('x', null)).not.toBe('system');
		expect(tileTone(REST, 20)).toBe('system');
	});
});
