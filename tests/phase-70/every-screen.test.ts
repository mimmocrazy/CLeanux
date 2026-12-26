/**
 * Phase 70: the whole app, every section and every inner tab, on a computer that says everything
 * twice.
 *
 * 1.1.2 went out with a green suite and an Updates screen that could not be drawn wherever apt
 * lists `libc6` for two architectures. Each screen had been tested with the tidy lists somebody had
 * written for it. Here every list the backend returns has each of its rows doubled, and no screen
 * may fall, complain on the console, or leave the previous one in its place.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { register } from '../../src/gallery/mockCore';
import { registerApp } from '../../src/gallery/compositions/appFixtures';
import { SECTIONS } from '../../src/lib/sections';
import { resetScanStores } from '../../src/lib/stores/scans.svelte';

const machine = vi.hoisted(() => ({ twice: true }));

/** Every list of rows, at any depth, with each row said twice. Bare numbers are measurements. */
function twice(value: unknown): unknown {
	if (Array.isArray(value)) {
		const rows = value.map(twice);
		return rows.every((row) => typeof row === 'number') ? rows : rows.flatMap((row) => [row, structuredClone(row)]);
	}
	if (value && typeof value === 'object') {
		return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, twice(each)]));
	}
	return value;
}

vi.mock('@tauri-apps/api/core', async () => {
	const core = await import('../../src/gallery/mockCore');
	return {
		...core,
		invoke: async (command: string, args?: Record<string, unknown>) => {
			const answer = await core.invoke(command, args);
			return machine.twice ? twice(answer) : answer;
		}
	};
});
vi.mock('@tauri-apps/api/window', () => import('../../src/gallery/mockWindow'));
vi.mock('@tauri-apps/api/webview', () => import('../../src/gallery/mockWebview'));
vi.mock('@tauri-apps/api/event', () => import('../../src/gallery/mockEvent'));

let complaints: unknown[][] = [];

beforeEach(() => {
	vi.useFakeTimers();
	resetScanStores();
	registerApp();
	machine.twice = true;
	complaints = [];
	vi.spyOn(console, 'error').mockImplementation((...args) => void complaints.push(args));
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

const settle = (milliseconds = 1500) => vi.advanceTimersByTimeAsync(milliseconds);
const main = () => document.querySelector('main')!;

async function open(label: string) {
	const rail = screen.getByRole('navigation', { name: 'Sections' });
	await fireEvent.click(within(rail).getByRole('button', { name: label }));
	await settle();
}

function expectWhole(where: string) {
	expect(complaints.map(([first]) => String(first)), where).toEqual([]);
	expect(screen.queryByText(/could not be shown/), where).toBeNull();
	expect(document.querySelectorAll('main .tab-panel'), where).toHaveLength(1);
	expect(main().textContent!.trim().length, where).toBeGreaterThan(20);
}

describe('a computer that says everything twice', () => {
	for (const { label } of SECTIONS) {
		it(`${label} is drawn, with all its tabs and folds`, async () => {
			render(App);
			await settle(4000);
			await open(label);
			expectWhole(label);

			// By place and not by name: a tab's name carries its count, which changes.
			const tabs = screen.queryAllByRole('tab').length;
			for (let index = 0; index < Math.max(1, tabs); index++) {
				const tab = screen.queryAllByRole('tab')[index];
				const name = tab?.textContent?.trim() ?? '';
				if (tab) {
					await fireEvent.click(tab);
					await settle();
				}
				const scan = within(main()).queryAllByRole('button', { name: /^(Scan|Start scan|Look)/ })[0];
				if (scan) {
					await fireEvent.click(scan);
					await settle(4000);
				}
				expectWhole(`${label} › ${name}`);
				// What is folded away is drawn only when it is opened.
				for (const fold of [...main().querySelectorAll<HTMLElement>('[aria-expanded="false"]:not([aria-haspopup])')].slice(0, 12)) {
					if (fold.isConnected) await fireEvent.click(fold);
				}
				await settle();
				expectWhole(`${label} › ${name}, unfolded`);
			}
		});
	}
});

describe('one package for two architectures', () => {
	it('is listed in Updates, and Home is gone', async () => {
		render(App);
		await settle(4000);
		const home = main().textContent!;
		await open('Updates');
		expect(main().textContent).not.toBe(home);
		expect(within(main()).getAllByRole('checkbox').length).toBeGreaterThan(2);
	});
});

describe('a screen that breaks', () => {
	it('says so in its own place, leaves the others working, and can be tried again', async () => {
		machine.twice = false;
		render(App);
		await settle(4000);
		// An answer without one of its lists: nothing the screen could be expected to draw.
		const summary = { total: 0, listening: 0, unattributed: 0, unattributed_other_user: 0 };
		register('scan_sockets', () => ({ sockets: [], summary, current_uid: 1000, unattributed_inodes: [], tables_unavailable: null }));
		await open('Ports');
		const failure = screen.getByText('Ports could not be shown').closest('[role="alert"]')!;
		expect(failure).toHaveTextContent('Nothing was changed on your computer');
		expect(document.querySelectorAll('main .tab-panel')).toHaveLength(1);

		await open('Disk usage');
		complaints = [];
		expectWhole('Disk usage, after the failure');

		await open('Ports');
		registerApp();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await settle();
		complaints = [];
		expectWhole('Ports, tried again');
	});
});
