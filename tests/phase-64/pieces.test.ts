/** Phase 64 — the small pieces the screens share: order, sentences, colour arithmetic, overlays. */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Segmented from '../../src/lib/Segmented.svelte';
import { afterDeleting } from '../../src/lib/cleanerItems';
import { morph } from '../../src/lib/dialogMorph';
import { readableOutcome } from '../../src/lib/format';
import { heldOrder } from '../../src/lib/heldOrder';
import { portal } from '../../src/lib/portal';
import { listed, plural } from '../../src/lib/sentence';
import { appHistory } from '../../src/lib/stores/appHistory.svelte';
import type { ProcessListing } from '../../src/lib/types';
import { contrast, css, mixRgb, parseColor } from '../../src/lib/viz/color';
import { cleanupGroupsFor, freedModelFor } from '../../src/lib/viz/diskModel';
import { watchColors, watchSurface } from '../../src/lib/viz/surface';

afterEach(() => vi.unstubAllGlobals());

describe('a list that keeps its order under the pointer', () => {
	const order = () => heldOrder<{ id: string }>((item) => item.id);
	const ids = (items: { id: string }[]) => items.map((item) => item.id).join('');
	const of = (text: string) => [...text].map((id) => ({ id }));

	it('holds places while somebody is on it, and lets go after', () => {
		const arrange = order();
		expect(ids(arrange(of('abc'), false, 'cpu'))).toBe('abc');
		expect(ids(arrange(of('cab'), true, 'cpu'))).toBe('abc');
		expect(ids(arrange(of('cab'), false, 'cpu'))).toBe('cab');
	});

	it('puts what has just appeared at the end, and closes over what has gone', () => {
		const arrange = order();
		arrange(of('abc'), false, 'cpu');
		expect(ids(arrange(of('zcya'), true, 'cpu'))).toBe('aczy');
	});

	it('obeys a new sort at once', () => {
		const arrange = order();
		arrange(of('abc'), false, 'cpu');
		expect(ids(arrange(of('cba'), true, 'name'))).toBe('cba');
	});
});

describe('sentences', () => {
	it('counts in words that agree', () => {
		expect([plural(1, 'port', 'ports'), plural(1284, 'port', 'ports'), plural(0, 'port', 'ports')]).toEqual(['1 port', '1,284 ports', '0 ports']);
		expect([listed([]), listed(['a']), listed(['a', 'b']), listed(['a', 'b', 'c'])]).toEqual(['', 'a', 'a and b', 'a, b and c']);
	});

	it('rewrites an outcome the way the rest of the app talks', () => {
		expect(readableOutcome('Deleted 1 item(s), freeing 4096000 bytes')).toBe('Deleted 1 item, freeing 3.9 MB');
		expect(readableOutcome('3 file(s) were skipped')).toBe('3 files were skipped');
		expect(readableOutcome('1 file(s) were skipped')).toBe('1 file was skipped');
		expect(readableOutcome('Nothing to do')).toBe('Nothing to do');
	});

	it('says what follows a deletion only for the caches it knows', () => {
		expect(afterDeleting('pip')).toBe('Downloaded again when needed');
		expect(afterDeleting('some-app-nobody-knows')).toBeUndefined();
	});
});

describe('colour arithmetic', () => {
	it('reads the forms a stylesheet gives back, and grey for anything else', () => {
		expect(parseColor(' #0af ')).toEqual([0, 170, 255]);
		expect(parseColor('#10a8c4')).toEqual([16, 168, 196]);
		expect(parseColor('rgb(1, 2, 3)')).toEqual([1, 2, 3]);
		expect(parseColor('rgba(1 2 3 / 0.5)')).toEqual([1, 2, 3]);
		expect(parseColor('')).toEqual([128, 128, 128]);
	});

	it('mixes, writes and compares', () => {
		expect(mixRgb([0, 0, 0], [100, 200, 50], 0.5)).toEqual([50, 100, 25]);
		expect(css([1.4, 2.6, 3])).toBe('rgb(1,3,3)');
		expect(css([1, 2, 3], 0.5)).toBe('rgba(1,2,3,0.500)');
		expect(contrast([255, 255, 255], [0, 0, 0])).toBeCloseTo(21);
	});
});

describe('a slab that is all slice', () => {
	it('is as large as what can be freed, and nothing when that is nothing', () => {
		const item = (path: string, size_bytes: number) => ({ path, name: path, size_bytes, original_path: null, deleted_at: null });
		const groups = cleanupGroupsFor({ cache: [item('/a', 5)], trash: [item('/b', 3)], apt_archives: [] });
		expect(freedModelFor(groups)).toMatchObject({ total: 8, used: 8, available: 0, rest: [] });
		expect(freedModelFor(cleanupGroupsFor({ cache: [], trash: [], apt_archives: [] }))).toBeNull();
	});
});

describe('overlays', () => {
	it('live in a host of their own at the end of the document, and leave nothing behind', () => {
		const home = document.createElement('div');
		const node = document.createElement('p');
		home.append(node);
		document.body.append(home);
		const action = portal(node);
		expect(home.contains(node)).toBe(false);
		expect(node.parentElement?.matches('body > [data-portal]')).toBe(true);
		action.destroy();
		expect(document.querySelector('[data-portal]')).toBeNull();
		expect(node.isConnected).toBe(false);
		home.remove();
	});

	it('do not travel when motion is reduced', () => {
		vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
		const node = document.createElement('div');
		node.innerHTML = '<div data-sheet></div><div data-content></div>';
		expect(morph(node, { origin: null })({ direction: 'in' })).toEqual({ duration: 0 });
	});
});

describe('a picture is told when the colours change, until it goes', () => {
	const settle = () => new Promise((done) => setTimeout(done));

	it.each([
		['watchColors', (seen: () => void) => watchColors(seen)],
		['watchSurface', (seen: () => void) => watchSurface(document.createElement('div'), () => {}, seen)]
	])('%s', async (_, watch) => {
		const seen = vi.fn();
		const stop = watch(seen);
		await settle();
		seen.mockClear();
		document.documentElement.dataset.scheme = 'paper';
		await settle();
		expect(seen).toHaveBeenCalledTimes(1);
		stop();
		document.documentElement.dataset.scheme = 'night';
		await settle();
		expect(seen).toHaveBeenCalledTimes(1);
		delete document.documentElement.dataset.scheme;
	});
});

describe('the memory of the Applications list', () => {
	it('adds one entry per listing, forgets old ones, and starts nothing', () => {
		appHistory.clear();
		const listing = { groups: [] } as unknown as ProcessListing;
		for (const at of [0, 1000, 2000, 3000, 500_000]) appHistory.add(listing, at);
		// Three from before the two minutes stay: the left edge of the picture is drawn from them.
		expect(appHistory.readings.map((reading) => reading.at)).toEqual([1000, 2000, 3000, 500_000]);
		appHistory.clear();
	});
});

describe('Segmented', () => {
	const options = [
		{ value: 'cpu', label: 'CPU' },
		{ value: 'memory', label: 'Memory' }
	];

	it('is one stop on the keyboard, and the arrows choose', async () => {
		const onChange = vi.fn();
		render(Segmented, { props: { options, value: 'cpu', label: 'Measure', onChange } as never });
		expect(screen.getByRole('radiogroup', { name: 'Measure' })).toBeTruthy();
		const [cpu, memory] = screen.getAllByRole('radio');
		expect([cpu.tabIndex, memory.tabIndex]).toEqual([0, -1]);
		expect(cpu.getAttribute('aria-checked')).toBe('true');

		await fireEvent.keyDown(cpu, { key: 'ArrowRight' });
		expect(onChange).toHaveBeenLastCalledWith('memory');
		expect(document.activeElement).toBe(memory);
		await fireEvent.keyDown(cpu, { key: 'ArrowLeft' });
		expect(onChange).toHaveBeenLastCalledWith('memory');
		await fireEvent.keyDown(cpu, { key: 'a' });
		expect(onChange).toHaveBeenCalledTimes(2);
	});
});
