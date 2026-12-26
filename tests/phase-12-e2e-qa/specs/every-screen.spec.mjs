// Phase 70: every section and every inner tab of the release build, with what this computer really
// has. A screen that fell, or any error in the page, is a failure whatever caused it.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { launchDesktop } from '../support/desktop.mjs';
import { waitUntil } from '../support/webdriver.mjs';

const SECTIONS = ['Home', 'Applications', 'Disk usage', 'Cleaner', 'Updates', 'Ports', 'Docker'];

/** @type {Awaited<ReturnType<typeof launchDesktop>>} */
let desktop;
before(async () => {
	desktop = await launchDesktop();
	await waitUntil(() => desktop.browser.find('nav button[aria-label="Home"]'), { timeout: 30_000, description: 'the app' });
	await desktop.browser.execute(() => {
		/** @type {string[]} */
		const errors = [];
		Object.assign(window, { pageErrors: errors });
		const report = console.error;
		console.error = (...args) => {
			errors.push(args.map((arg) => arg?.message ?? String(arg)).join(' '));
			report(...args);
		};
		addEventListener('error', (event) => errors.push(event.message));
		addEventListener('unhandledrejection', (event) => errors.push(String(event.reason)));
	});
});
after(async () => { await desktop?.stop(); });

const state = () => desktop.browser.execute(() => ({
	errors: /** @type {any} */ (window).pageErrors.splice(0),
	fallen: document.querySelector('main')?.textContent?.includes('could not be shown') ?? true,
	screens: document.querySelectorAll('main .tab-panel').length,
	section: document.querySelector('nav button[aria-current="page"]')?.getAttribute('aria-label'),
	tabs: document.querySelectorAll('[role="tab"]').length,
	words: document.querySelector('main')?.textContent?.trim().length ?? 0,
}));

/** @param {string} section @param {string} where */
async function check(section, where) {
	// Long enough for the lists to come back from the system and be drawn.
	await pause(1500);
	const { errors, fallen, screens, section: current, tabs, words } = await state();
	assert.deepEqual({ errors, fallen, screens, current }, { errors: [], fallen: false, screens: 1, current: section }, where);
	assert.ok(words > 20, `${where} is empty`);
	return tabs;
}

describe('every screen is drawn on this computer', { concurrency: false }, () => {
	for (const section of SECTIONS) {
		it(section, { timeout: 60_000 }, async () => {
			await desktop.browser.execute((label) => {
				/** @type {HTMLElement} */ (document.querySelector(`nav button[aria-label="${label}"]`)).click();
			}, section);
			const tabs = await check(section, section);
			for (let index = 1; index < tabs; index++) {
				const name = await desktop.browser.execute((place) => {
					const tab = /** @type {HTMLElement} */ (document.querySelectorAll('[role="tab"]')[place]);
					tab.click();
					return tab.textContent?.trim() ?? '';
				}, index);
				await check(section, `${section} › ${name}`);
			}
		});
	}
});
