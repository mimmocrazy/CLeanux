import assert from 'node:assert/strict';
import { after, before, describe, it as nodeTest } from 'node:test';
import { launchDesktop } from '../support/desktop.mjs';
import { waitUntil } from '../support/webdriver.mjs';
import { clickAndAssertResponsive } from '../support/responsiveness.mjs';

/** @type {Awaited<ReturnType<typeof launchDesktop>>} */
let desktop;
before(async () => { desktop = await launchDesktop(); });
after(async () => { await desktop?.stop(); });

/** @param {string} selector */
const find = (selector) => desktop.browser.find(selector);
/** @param {string} section */
const refreshButton = (section) => `header.page-header button[aria-label="Refresh ${section}"]`;

/** @param {string} selector */
async function waitForElement(selector, clickable = false, timeout = 10_000) {
	return waitUntil(async () => {
		const element = await find(selector);
		if (!element) return false;
		const ready = await desktop.browser.execute((el, checkClick) => {
			if (checkClick) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
			const rect = el.getBoundingClientRect();
			const style = getComputedStyle(el);
			if (!rect.width || !rect.height || style.visibility !== 'visible' || style.opacity === '0') return false;
			if (!checkClick) return true;
			const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
			return !el.matches(':disabled, [aria-disabled="true"]') && el.contains(top);
		}, element, clickable);
		return ready && element;
	}, { timeout, description: selector });
}

// WebKitGTK pointer coordinates can drift after several clicks. Check hit testing first,
// then dispatch the same DOM click used in the original suite.
/** @param {string} selector */
async function click(selector) {
	const element = await waitForElement(selector, true);
	await desktop.browser.execute((el) => el.click(), element);
}

/** @param {string} label */
async function openTab(label) {
	await click(`nav button[aria-label="${label}"]`);
	await waitUntil(() => desktop.browser.execute((title) =>
		document.querySelector('nav button[aria-current="page"]')?.getAttribute('aria-label') === title &&
		// Home names itself with a screen-reader heading; every other screen uses the page header.
		[...document.querySelectorAll('h1')].some((h) => h.textContent?.trim() === title), label),
	{ description: label });
}

/** @param {string} section @param {string} label */
async function openSubTab(section, label) {
	await openTab(section);
	const selector = `//button[@role="tab"][span[normalize-space(.)="${label}"]]`;
	await click(selector);
	await waitUntil(async () => {
		const tab = await find(selector);
		return tab && desktop.browser.execute((el) => el.getAttribute('aria-selected') === 'true', tab);
	}, { description: label });
}

/** @param {string} section @param {number} [maxRoundTripMs] */
async function measureRefresh(section, maxRoundTripMs) {
	const button = await waitForElement(refreshButton(section), true, 30_000);
	const result = await clickAndAssertResponsive(desktop.browser, button, { maxRoundTripMs });
	assert.ok(result.roundTrips.length > 0);
}

/** @param {string} name @param {import('node:test').TestFn} run */
function it(name, run) {
	return nodeTest(name, { timeout: 60_000 }, run);
}

describe('UI stays responsive during backend calls', { concurrency: false }, () => {
	it('Home and Ports — refresh the socket list and return to the dashboard', async () => {
		await waitForElement('.home [data-metric="cleanup"]');
		await openTab('Ports');
		await waitForElement('.ports');
		await measureRefresh('Ports');
		await openTab('Home');
		await waitForElement('.home [data-metric="updates"]');
	});

	it('Disk usage — measure the chosen folder again', async () => {
		await openTab('Disk usage');
		await click('button[role="combobox"][aria-label="Folder to measure"]');
		await click('//li[@role="option"][normalize-space(.)="Home folder"]');
		await measureRefresh('Disk usage', 2_500);
	});

	it('Updates — scan all available managers', async () => {
		await openTab('Updates');
		await measureRefresh('Updates');
	});

	it('Docker — refresh the container listing and reclaimable space', async t => {
		await openTab('Docker');
		await waitUntil(async () => (await find(refreshButton('Docker'))) || find('.docker .unavailable-actions'));
		if (await find('.docker .unavailable-actions')) return t.skip('Docker unavailable');
		await measureRefresh('Docker');
	});

	it('Applications / Installed — refresh the installed application list', async () => {
		await openSubTab('Applications', 'Installed');
		await measureRefresh('Applications');
	});

	it('Cleaner / Packages — refresh old Snap revisions and unused Flatpak runtimes', async t => {
		await openSubTab('Cleaner', 'Packages');
		await waitForElement('.packages');
		if (!(await find(refreshButton('Cleaner')))) {
			await waitForElement('//p[contains(., "Snap is not installed")]');
			await waitForElement('//p[contains(., "Flatpak is not installed")]');
			return t.skip('Snap and Flatpak unavailable');
		}
		await measureRefresh('Cleaner');
	});

	it('Cleaner / Configs — scan residual dpkg configurations', async t => {
		await openSubTab('Cleaner', 'Configs');
		const unsupported = '//p[normalize-space(.)="Coming soon for Fedora/Arch"]';
		await waitUntil(async () => (await find('.dpkg')) || find(unsupported));
		if (await find(unsupported)) return t.skip('No dpkg support');
		await measureRefresh('Cleaner');
	});
});
