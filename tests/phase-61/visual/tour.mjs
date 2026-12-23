#!/usr/bin/env node
/**
 * Phase 61A — screenshot every section and sub-tab of the real app.
 *
 * Drives the release binary through `tauri-driver` (which fronts WebKitWebDriver), walks the
 * nav and each section's sub-tabs, and writes one PNG per screen × scheme × window size to
 * `target/visual/shots/`. The redesign loop compares these against the pre-61 baseline.
 *
 * Isolation (CLAUDE.md): the app reads `$XDG_CONFIG_HOME/cleanux/preferences.json` first, so a
 * fresh temp directory seeded with `onboarding_completed: true` keeps the run off the real
 * `~/.config` and past the welcome wizard. The screens show this machine's live data — that is
 * what this harness is for; states the machine cannot produce belong in the gallery.
 *
 * Run through `make shots`.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSession } from '../../phase-12-e2e-qa/support/webdriver.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = join(ROOT, 'target/visual/shots');
const APP = join(ROOT, 'target/release/cleanux');
const DRIVER = process.env.TAURI_DRIVER ?? join(homedir(), '.cargo/bin/tauri-driver');
/* `TOUR_DRIVER_PORT` / `TOUR_NATIVE_PORT` move the drivers when something else on the machine holds them. */
const DRIVER_PORT = Number(process.env.TOUR_DRIVER_PORT ?? 4446);
const NATIVE_PORT = Number(process.env.TOUR_NATIVE_PORT ?? 4447);

/* Nav label → sub-tab labels. A label not on screen is reported and skipped, so the tour keeps
   running while 61B–61G rename and move things; update it in the sub-phase that renames. */
const TOUR = [
	['Home', []],
	['Applications', ['Running', 'Installed', 'Startup', 'Services']],
	['Disk usage', []],
	['Cleaner', ['System & Trash', 'Dev Environments', 'Leftovers', 'Large Files', 'Packages', 'Configs']],
	['Updates', ['Apt', 'Dnf', 'Pacman', 'Snap', 'Flatpak']],
	['Ports', []],
	['Docker', []],
];
const SCHEMES = (process.env.SHOTS_SCHEMES ?? 'night,paper').split(',');
const SIZES = (process.env.SHOTS_SIZES ?? '1440x900,800x560').split(',').map((s) => s.split('x').map(Number));
const SETTLE_MS = Number(process.env.SHOTS_SETTLE_MS ?? 2500);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function waitForPort(port, timeoutMs = 30_000) {
	const deadline = Date.now() + timeoutMs;
	return new Promise((resolve, reject) => {
		const attempt = () => {
			const socket = createConnection({ port, host: '127.0.0.1' });
			socket.once('connect', () => {
				socket.end();
				resolve();
			});
			socket.once('error', () => {
				socket.destroy();
				if (Date.now() > deadline) reject(new Error(`port ${port} never opened`));
				else setTimeout(attempt, 250);
			});
		};
		attempt();
	});
}

const configHome = mkdtempSync(join(tmpdir(), 'cleanux-shots-config-'));
mkdirSync(join(configHome, 'cleanux'));
writeFileSync(join(configHome, 'cleanux/preferences.json'), JSON.stringify({ onboarding_completed: true }));

const driver = spawn(DRIVER, ['--port', String(DRIVER_PORT), '--native-port', String(NATIVE_PORT)], {
	env: { ...process.env, XDG_CONFIG_HOME: configHome },
	stdio: ['ignore', 'ignore', 'inherit'],
});
function cleanup() {
	driver.kill('SIGTERM');
	rmSync(configHome, { recursive: true, force: true });
}
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));

mkdirSync(OUT, { recursive: true });
await waitForPort(DRIVER_PORT);

const browser = await startSession(DRIVER_PORT, { 'tauri:options': { application: APP } });

/* A synthetic click: WebDriver's own pointer click refuses an element under a transient overlay
   (a toast, a fading panel) that a person would click straight through. */
async function jsClick(element) {
	await browser.execute((el) => el.click(), element);
}

/* Phase 61B: sub-views are the header's underline tabs (`role="tab"`, label then an optional
   figure), and a view this machine lacks is folded under "not on this system" — opened here so
   the tour still shoots it, the way a person would reach it. */
async function findButton(label, subTab) {
	const xpath = subTab
		? `//button[@role="tab"][normalize-space(.)="${label}" or starts-with(normalize-space(.),"${label} ")]`
		: `//nav//button[contains(normalize-space(.),"${label}")]`;
	const element = await browser.find(xpath);
	if (element || !subTab) return element;
	const more = await browser.find('//button[contains(@class,"more-trigger")]');
	if (!more) return null;
	if (!(await browser.execute(el => el.getAttribute('aria-expanded') === 'true', more))) await jsClick(more);
	return browser.find(`//ul[contains(@class,"more-list")]//button[normalize-space(.)="${label}"]`);
}

/* A cold first visit (systemd's unit list, the first scan) can outlast the settle pause; shoot
   the screen once its progress bars are gone, the way a person would see it, or after 20 s. */
async function settleLoading() {
	for (let waited = 0; waited < 20_000; waited += 250) {
		const busy = await browser.execute(() => document.querySelector('main [role="progressbar"]') !== null);
		if (!busy) return;
		await pause(250);
	}
}

const missing = new Set();
/* Phase 61D.1: a control drawn on screen is not a control a pointer can reach. The titlebar
   strip once sat transparently over the header's Refresh and ate every click, and no unit test
   could see it — they dispatch clicks straight to the element. Here the real WebKitGTK build
   answers the question the pointer asks: what is topmost at this control's centre? */
const covered = new Set();
let refreshesSeen = 0;
async function hitTest(screen) {
	const { blocked, refreshes } = await browser.execute(() => {
		const selectors = ['.page-header button.refresh', '.titlebar .control'];
		const out = [];
		for (const selector of selectors) {
			for (const el of document.querySelectorAll(selector)) {
				const box = el.getBoundingClientRect();
				if (box.width === 0 || box.height === 0) continue;
				const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
				if (!top || !el.contains(top)) out.push(el.getAttribute('aria-label') ?? selector);
			}
		}
		return { blocked: out, refreshes: document.querySelectorAll('.page-header button.refresh').length };
	});
	refreshesSeen += refreshes;
	for (const label of blocked) covered.add(`${screen}: ${label}`);
}
let written = 0;
try {
	await pause(SETTLE_MS);
	for (const [width, height] of SIZES) {
		await browser.setWindowSize(width, height);
		for (const scheme of SCHEMES) {
			await browser.execute((s) => {
				document.documentElement.dataset.scheme = s;
			}, scheme);
			let n = 0;
			for (const [section, subs] of TOUR) {
				const tab = await findButton(section, false);
				if (!tab) {
					missing.add(`nav: ${section}`);
					continue;
				}
				await jsClick(tab);
				await pause(SETTLE_MS);
				const shots = subs.length === 0 ? [null] : subs;
				for (const sub of shots) {
					if (sub) {
						const segment = await findButton(sub, true);
						if (!segment) {
							missing.add(`${section} › ${sub}`);
							continue;
						}
						await jsClick(segment);
						await pause(SETTLE_MS);
					}
					await settleLoading();
					n += 1;
					const name = [String(n).padStart(2, '0'), slug(section), sub && slug(sub)].filter(Boolean).join('-');
					await hitTest(`${scheme}-${width}/${name}`);
					const file = join(OUT, `${scheme}-${width}`, `${name}.png`);
					mkdirSync(dirname(file), { recursive: true });
					await browser.saveScreenshot(file);
					written += 1;
				}
			}
		}
	}
} finally {
	await browser.deleteSession().catch(() => {});
}
for (const label of missing) console.log(`  not on screen: ${label}`);
for (const label of covered) console.log(`  covered, a click would miss it: ${label}`);
console.log(`shots: ${written} screenshots in ${OUT.slice(ROOT.length + 1)}/`);
// The live driver child keeps the event loop busy, so `exit` (and `cleanup`) would never fire
// on its own and `make shots` would hang after its last shot. Leave explicitly.
/* A selector that stopped matching would pass every screen vacuously. */
if (refreshesSeen === 0) console.log('  no header Refresh found on any screen: the hit-test checked nothing');
process.exit(covered.size > 0 || refreshesSeen === 0 ? 1 : 0);
