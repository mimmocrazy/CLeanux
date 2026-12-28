#!/usr/bin/env node
/**
 * Phase 74 — every screen, every tab and every confirmation, at every width a window can have.
 *
 * It drives the gallery's `live-app` page (the real App over a mocked `invoke`, so nothing on the
 * machine is read or changed) in the WebKitGTK the Tauri window uses, resizes the window, and
 * measures what is on it. It fails when:
 *
 *   - something with text is past the window's edge, or the page scrolls sideways;
 *   - a name or a title is cut, or squeezed to nothing;
 *   - any other text is cut without a `title` that gives it whole;
 *   - two pieces of text are drawn over each other;
 *   - in Italian (`NARROW_LANG=it`), a sentence is still in English.
 *
 * The pictures go to `target/visual/narrow/`, for the eye. Run it with `make narrow`.
 * `NARROW_SYSTEM=ready` walks a machine whose system is one image, with a new one downloaded
 * (`offered`: to download; `current`: none), which is phase 76.
 * `NARROW_THEME=dark` takes the pictures in the dark theme.
 * `NARROW_WIDTHS=640` and `NARROW_SCREENS=1,5` (rail positions) shorten a run while working.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startSession, waitUntil } from '../../phase-12-e2e-qa/support/webdriver.mjs';
import { inspect } from './inspect.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const LANG = process.env.NARROW_LANG === 'it' ? 'it' : 'en';
const SYSTEM = process.env.NARROW_SYSTEM ?? '';
const DARK = process.env.NARROW_THEME === 'dark';
const OUT = join(ROOT, `target/visual/narrow${LANG === 'it' ? '-it' : ''}${SYSTEM && `-${SYSTEM}`}${DARK ? '-dark' : ''}`);
const GALLERY_PORT = 1430;
const DRIVER_PORT = Number(process.env.GALLERY_DRIVER_PORT ?? 4445);
const BROWSER = process.env.GALLERY_BROWSER ?? '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser';
/* 640 is the smallest window; 683 is half of a 1366 laptop; 800 was the smallest until 1.1.4. */
const WIDTHS = (process.env.NARROW_WIDTHS ?? '1440,800,683,640').split(',').map(Number);
const SCREENS = process.env.NARROW_SCREENS?.split(',').map(Number) ?? null;
/* What there is to see, the same in every language. Fewer means the walk broke, or that a screen
   offers less in one language than in the other: a walk that saw less must not pass. A system that is one image has no apt and no snap to ask about. */
const LEAST = { screens: 8, views: 20, dialogs: SYSTEM ? 20 : 22 };

function portOpens(port, timeoutMs = 30_000) {
	const deadline = Date.now() + timeoutMs;
	return new Promise((resolve, reject) => {
		const attempt = () => {
			const socket = createConnection({ port, host: '127.0.0.1' });
			socket.once('connect', () => (socket.end(), resolve()));
			socket.once('error', () => {
				socket.destroy();
				if (Date.now() > deadline) reject(new Error(`port ${port} never opened`));
				else setTimeout(attempt, 200);
			});
		};
		attempt();
	});
}

/* Four windows walk at once, each its own screens; the longest screens are kept apart. */
const SHARES = [[0, 1], [3], [4, 5], [2, 6, 7]]
	.map((share) => share.filter((screen) => SCREENS === null || SCREENS.includes(screen)))
	.filter((share) => share.length > 0);
const children = [
	spawn(join(ROOT, 'node_modules/.bin/vite'), ['--config', 'vite.gallery.config.ts', '--host', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] }),
	...SHARES.map((_, i) => spawn('WebKitWebDriver', [`--port=${DRIVER_PORT + i}`], { stdio: 'ignore' }))
];
const stop = () => children.forEach((child) => child.kill());
process.on('exit', stop);
/* Stopped by hand, it must not leave its server behind for the next walk to talk to. */
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));

/* A whole walk starts from nothing: a picture of last week must not pass for one of today. */
if (!SCREENS) rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
/* What a screen in Italian may say in English: what the machine itself is called or wrote, which is
   what the gallery's invented machine is made of, and the handful of words both languages share. */
const MACHINE = ['appFixtures.ts', 'liveFixtures.ts'].map((file) => readFileSync(join(ROOT, 'src/gallery/compositions', file), 'utf8')).join('\n');
const ITALIAN = LANG === 'it' ? await catalogue() : {};
/** English sentences the catalogue turns into something else. */
const ENGLISH = new Set(Object.entries(ITALIAN).map(([key, italian]) => [key.replace(/\|[a-z ]+$/, ''), italian]).filter(([key, italian]) => key !== italian && !Object.values(ITALIAN).includes(key)).map(([key]) => key));
/** Words the English says and the Italian never does, for what was put together from pieces. */
const words = (text) => text.replace(/\{\w+\}/g, ' ').toLowerCase().match(/(?<![\w./~-])[a-z]{3,}(?![\w./-])/g) ?? [];
const BOTH = new Set(words([...Object.values(ITALIAN), MACHINE].join(' ')));
const ONLY_ENGLISH = new Set(words(Object.keys(ITALIAN).join(' ')).filter((word) => !BOTH.has(word)));
const COMMON = /(?<![\w-])(the|this|is|are|was|of|and|to|from|with|your|not|by|for|every|nothing|its|ago|used|items?)(?![\w-])/i;

async function catalogue() {
	const source = readFileSync(join(ROOT, 'src/lib/i18n/it.ts'), 'utf8');
	const { it } = await import(`data:text/javascript,${encodeURIComponent(source.replace(/\} as const;/, '};'))}`);
	return it;
}

function stillEnglish(shown) {
	/* A command is quoted as it runs, and a language is listed under its own name. */
	const text = shown.replace(/(?:systemctl|brew)( \w+)?( --\w+)* \w+/g, '');
	if (MACHINE.includes(shown) || shown === 'English') return false;
	return ENGLISH.has(text) || COMMON.test(text) || words(text).some((word) => ONLY_ENGLISH.has(word));
}

const problems = [];
const seen = { screens: 0, views: 0, dialogs: 0 };

async function measure(browser, label) {
	for (const width of WIDTHS) {
		/* A busy machine now and then drops a resize: ask again before calling it a fault. */
		for (let ask = 0; ask < 3; ask++) {
			await browser.setWindowSize(width, 760);
			await pause(350);
			if (Math.abs((await browser.execute(() => window.innerWidth)) - width) <= 1) break;
		}
		const found = await browser.execute(inspect);
		await browser.saveScreenshot(join(OUT, `${label.replace(/[^\w-]+/g, '_')}-${width}.png`));
		if (Math.abs(found.width - width) > 1) problems.push(`${label} @${width}: the window is ${found.width} wide`);
		if (LANG === 'it') for (const text of found.texts) if (stillEnglish(text)) problems.push(`${label}: still in English: "${text}"`);
		for (const problem of found.problems) problems.push(`${label} @${width}: ${problem}`);
	}
}

const dialogOpen = (browser) => browser.execute(() => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null);

async function closeDialog(browser) {
	await browser.execute(() => {
		const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]');
		const cancel = [...(dialog?.querySelectorAll('button') ?? [])].find((b) => /^(Cancel|Close|Keep|Annulla|Chiudi$|Mantieni)/.test(b.innerText.trim()));
		if (cancel) cancel.click();
		else (document.activeElement ?? window).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	});
	await waitUntil(async () => !(await dialogOpen(browser)), { timeout: 3000 }).catch(() => problems.push('a dialog did not close'));
	await pause(250);
}

/** A button whose label ends in "…" asks before it acts: each one is a confirmation to look at. */
async function dialogs(browser, label) {
	const asking = () =>
		browser.execute(() => {
			const kinds = new Map();
			for (const [i, b] of [...document.querySelectorAll('button, [role="menuitem"]')].entries()) {
				const text = b.innerText.trim();
				if (!b.disabled && b.offsetWidth > 0 && /(…|\.\.\.)$/.test(text)) {
					const kind = text.replace(/[\d.,]+ ?\w?B?/g, '#');
					if (!kinds.has(kind)) kinds.set(kind, i);
				}
			}
			return [...kinds];
		});
	const done = new Set();
	for (const menus of [false, true]) {
		if (menus) {
			const opened = await browser.execute(() => {
				const menu = [...document.querySelectorAll('.content [aria-haspopup="menu"]')].find((b) => b.offsetWidth > 0 && !b.disabled);
				menu?.click();
				return menu !== undefined;
			});
			if (!opened) return;
			await pause(250);
		}
		for (const [kind] of await asking()) {
			if (done.has(kind)) continue;
			done.add(kind);
			if (menus && !(await browser.execute(() => document.querySelector('[role="menu"]') !== null))) {
				await browser.execute(() => [...document.querySelectorAll('.content [aria-haspopup="menu"]')].find((b) => b.offsetWidth > 0 && !b.disabled)?.click());
				await pause(250);
			}
			const at = (await asking()).find(([other]) => other === kind);
			if (!at) continue;
			await browser.execute((i) => document.querySelectorAll('button, [role="menuitem"]')[i].click(), at[1]);
			await pause(700);
			if (!(await dialogOpen(browser))) continue;
			seen.dialogs += 1;
			await measure(browser, `${label} dialog ${kind.replace(/…$/, '')}`);
			await closeDialog(browser);
			await browser.setWindowSize(WIDTHS[0], 760);
			await pause(200);
		}
	}
}

/** Disk usage opens on the whole disk, where nothing can be ticked: its boxes are further in. */
async function homeFolder(browser, label) {
	await browser.setWindowSize(WIDTHS[0], 760);
	for (const folder of ['home', 'sam']) {
		await browser.execute((wanted) => [...document.querySelectorAll('.name.openable')].find((b) => b.innerText.trim() === wanted)?.click(), folder);
		await pause(900);
	}
	const boxes = await browser.execute(() => {
		document.querySelector('.entries .twist')?.click();
		const found = document.querySelectorAll('.entries input[type="checkbox"]');
		found[0]?.click();
		return found.length;
	});
	if (boxes === 0) problems.push(`${label} home: no box in the home folder`);
	await pause(700);
	seen.views += 1;
	await measure(browser, `${label} home`);
	await dialogs(browser, `${label} home`);
}

async function walk(share, port) {
	await portOpens(port);
	const browser = await startSession(port, {
		'webkitgtk:browserOptions': { binary: BROWSER, args: ['--automation'] }
	});
	try {
		await browser.setWindowSize(WIDTHS[0], 760);
		await browser.url(`http://127.0.0.1:${GALLERY_PORT}/?page=live-app&scheme=${DARK ? 'night' : 'paper'}&lang=${LANG}${SYSTEM && `&system=${SYSTEM}`}`);
		await waitUntil(() => browser.execute(() => document.querySelectorAll('.rail-item').length > 0), { timeout: 20_000 });
		await pause(3000);
		for (const screen of share) {
			seen.screens += 1;
			await browser.execute((i) => document.querySelectorAll('.rail-item')[i].click(), screen);
			await pause(1000);
			const name = await browser.execute(() => document.querySelector('h1')?.innerText.trim() ?? 'Untitled');
			const tabs = await browser.execute(() => [...document.querySelectorAll('button.tab')].filter((t) => t.offsetWidth).map((t) => t.innerText.trim().split('\n')[0]));
			for (let tab = 0; tab < Math.max(1, tabs.length); tab++) {
				await browser.setWindowSize(WIDTHS[0], 760);
				if (tabs.length > 0) {
					await browser.execute((i) => [...document.querySelectorAll('button.tab')].filter((t) => t.offsetWidth)[i].click(), tab);
					await pause(800);
				}
				const label = `${screen}-${tab} ${name}${tabs[tab] ? ` ${tabs[tab]}` : ''}`;
				seen.views += 1;
				await measure(browser, label);
				/* Then with the first row opened, which is where a hidden column is found, and the first
				   box ticked, which brings the bar that acts on it. */
				await browser.setWindowSize(WIDTHS[0], 760);
				const touched = await browser.execute(() => {
					const row = [...document.querySelectorAll('.content [aria-expanded="false"]:not([aria-haspopup])')].find((b) => b.offsetWidth);
					row?.click();
					const box = [...document.querySelectorAll('.content input[type="checkbox"]:not([role="switch"])')].find((b) => b.offsetWidth && !b.checked && !b.disabled);
					box?.click();
					return row !== undefined || box !== undefined;
				});
				if (touched) {
					await pause(500);
					await measure(browser, `${label} opened`);
					await browser.setWindowSize(WIDTHS[0], 760);
				}
				await dialogs(browser, label);
				if (screen === 2) await homeFolder(browser, label);
			}
		}
	} finally {
		await browser.deleteSession().catch(() => {});
	}
}

try {
	await portOpens(GALLERY_PORT);
	const walks = await Promise.allSettled(SHARES.map((share, i) => walk(share, DRIVER_PORT + i)));
	for (const { reason } of walks) if (reason) problems.push(`a walk stopped: ${reason.stack ?? reason}`);
} finally {
	stop();
}

if (!SCREENS) {
	for (const [what, least] of Object.entries(LEAST)) {
		if (seen[what] < least) problems.push(`only ${seen[what]} ${what} were seen, not ${least}`);
	}
}
console.log(`${seen.views} views and ${seen.dialogs} dialogs at ${WIDTHS.join(', ')} px. Pictures: ${OUT}`);
for (const problem of problems) console.log(`  FAIL ${problem.replace(/\s+/g, ' ')}`);
console.log(problems.length === 0 ? 'Nothing cut, nothing lost.' : `${problems.length} problems.`);
process.exit(problems.length === 0 ? 0 : 1);
