/** Phase 70: no list the machine fills in is drawn by a key that could come twice. */
import { render } from '@testing-library/svelte';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GradualList from './GradualList.svelte';

const src = join(__dirname, '../../src');

/** Lists written by hand or numbered by us: the reason each of them cannot repeat. */
const OURS: Record<string, string> = {
	'AppFlow.svelte': 'series come from a Map of applications, one entry per key',
	'CleanupConfirmDialog.svelte': 'one group per category, built from a Map',
	'CleanupView.svelte': 'the fixed groups of the Cleaner',
	'FlatpakUnusedList.svelte': 'one group per runtime, built from a Map',
	'FootnoteBand.svelte': 'sentences written in the app',
	'HomeView.svelte': 'fixed parts, fixed managers, and processors by position',
	'InnerTabs.svelte': 'the fixed tabs of a section',
	'Loader.svelte': 'the fixed waves of the name',
	'LogDrawer.svelte': 'lines numbered as they arrive',
	'MachineFacts.svelte': 'fixed labels',
	'NavRail.svelte': 'the fixed sections',
	'ProcessList.svelte': 'the fixed columns',
	'ResizeHandles.svelte': 'the fixed edges of the window',
	'RowMenu.svelte': 'verbs written in the app',
	'Segmented.svelte': 'options written in the app',
	'SettingsView.svelte': 'the two fixed links',
	'Silhouette.svelte': 'by position',
	'Skeleton.svelte': 'by position',
	'SocketList.svelte': 'by position, and the fixed folded groups',
	'ToastProvider.svelte': 'numbered as they appear',
	'UpgradeList.svelte': 'the fixed groups of the list'
};

describe('every list', () => {
	const loops = ['', 'lib'].flatMap((folder) =>
		readdirSync(join(src, folder))
			.filter((name) => name.endsWith('.svelte'))
			.flatMap((name) =>
				[...readFileSync(join(src, folder, name), 'utf8').matchAll(/\{#each ([^\n]+)/g)].map(([, loop]) => ({ name, loop }))
			)
	);

	it('goes through keyed(), or is known to be ours', () => {
		expect(loops.length).toBeGreaterThan(40);
		const loose = loops.filter(({ name, loop }) => !loop.startsWith('keyed(') && !(name in OURS));
		expect(loose).toEqual([]);
	});

	it('has no excuse left over for a list that is gone', () => {
		const used = new Set(loops.filter(({ loop }) => !loop.startsWith('keyed(')).map(({ name }) => name));
		expect(Object.keys(OURS).filter((name) => !used.has(name))).toEqual([]);
	});
});

describe('a long list', () => {
	afterEach(() => vi.useRealTimers());

	it('starts with the rows on screen and is whole a moment later', async () => {
		vi.useFakeTimers();
		const { container, rerender } = render(GradualList, { total: 200 });
		const rows = () => container.querySelectorAll('li').length;
		expect(rows()).toBe(16);
		await vi.advanceTimersByTimeAsync(40);
		expect(rows()).toBeGreaterThan(16);
		expect(rows()).toBeLessThan(200);
		await vi.advanceTimersByTimeAsync(1000);
		expect(rows()).toBe(200);

		// Filtered and back: nothing that was drawn is drawn in steps again.
		await rerender({ total: 3 });
		expect(rows()).toBe(3);
		await rerender({ total: 200 });
		expect(rows()).toBe(200);
	});

	it('asks for no frames once it is whole', async () => {
		vi.useFakeTimers();
		render(GradualList, { total: 20 });
		await vi.advanceTimersByTimeAsync(200);
		const ask = vi.spyOn(globalThis, 'requestAnimationFrame');
		await vi.advanceTimersByTimeAsync(1000);
		expect(ask).not.toHaveBeenCalled();
	});
});
