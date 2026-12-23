#!/usr/bin/env node
/**
 * Phase 61A — screenshot the design gallery in a real WebKitGTK.
 *
 * The gallery (`vite.gallery.config.ts`, `src/gallery/`) renders the token sheet, the primitives
 * and the view states against a mocked `invoke`. This script serves it, drives the system
 * MiniBrowser — the same WebKitGTK engine the Tauri window uses, so fonts, `color-mix()` and
 * `font-stretch` render as they will in the app — through `WebKitWebDriver`, and writes one PNG
 * per page × scheme × width to `target/visual/gallery/`.
 *
 * Run it through `make gallery`, which wraps it in a virtual X display.
 */
import { setTimeout as pause } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSession, waitUntil } from '../../phase-12-e2e-qa/support/webdriver.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = join(ROOT, 'target/visual/gallery');
const GALLERY_PORT = 1430;
/* `GALLERY_DRIVER_PORT` moves the driver off 4445 when something else on the machine holds it. */
const DRIVER_PORT = Number(process.env.GALLERY_DRIVER_PORT ?? 4445);
const BROWSER = process.env.GALLERY_BROWSER ?? '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser';

const PAGES = (process.env.GALLERY_PAGES ?? 'foundation').split(',');
const SCHEMES = ['night', 'paper'];
const WIDTHS = [1440, 800];
/* `GALLERY_HOVER=".rail-item@1"` rests the pointer on the second match before each shot and
   suffixes the file `-hover`: hover states are design too, and a still shot never shows them. */
const HOVER = process.env.GALLERY_HOVER ? process.env.GALLERY_HOVER.split('@') : null;
/* `GALLERY_SCROLL=".row.more"` scrolls the first match into view before each shot: the live
   pages scroll inside the app's own viewport, so the end of a long list is otherwise never seen. */
const SCROLL = process.env.GALLERY_SCROLL ?? null;
/* The virtual display in `make gallery` is 2000×4000; a page taller than that is clipped. */
const MAX_HEIGHT = 4000;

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

const children = [];
function start(command, args) {
	const child = spawn(command, args, { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
	children.push(child);
	return child;
}
function stopAll() {
	for (const child of children) child.kill('SIGTERM');
}
process.on('exit', stopAll);
process.on('SIGINT', () => process.exit(130));

mkdirSync(OUT, { recursive: true });
start(join(ROOT, 'node_modules/.bin/vite'), ['--config', 'vite.gallery.config.ts']);
start('/usr/bin/WebKitWebDriver', [`--port=${DRIVER_PORT}`]);
await Promise.all([waitForPort(GALLERY_PORT), waitForPort(DRIVER_PORT)]);

const browser = await startSession(DRIVER_PORT, {
	'webkitgtk:browserOptions': { binary: BROWSER, args: ['--automation'] },
});

/* Phase 61D.2 — a sticky list head must keep sticking inside its list (`.bleed` since Phase 64). A list that clips with
   `overflow: hidden` (or scrolls) becomes the head's scroll container and the head stops pinning;
   `overflow: clip` does not. Checked on every shot; with `GALLERY_SCROLL` the list is scrolled,
   so a head whose card has passed the top must sit at the top of the scrollport, not above it. */
function stickyProblems() {
	const problems = [];
	const scrolls = (el) => /(auto|scroll|hidden)/.test(getComputedStyle(el).overflowY + getComputedStyle(el).overflowX);
	const name = (el) => `${el.tagName.toLowerCase()}.${[...el.classList].filter((c) => !c.startsWith('svelte-')).join('.')}`;
	for (const el of document.querySelectorAll('*')) {
		if (getComputedStyle(el).position !== 'sticky') continue;
		const card = el.closest('.bleed');
		if (!card) continue;
		let scroller = el.parentElement;
		while (scroller && scroller !== document.documentElement && !scrolls(scroller)) scroller = scroller.parentElement;
		if (scroller && card.contains(scroller)) {
			problems.push(`${name(el)}: ${name(scroller)} inside its card is a scroll container`);
			continue;
		}
		if (!scroller || scroller === document.documentElement) continue;
		const port = scroller.getBoundingClientRect();
		const head = el.getBoundingClientRect();
		const box = card.getBoundingClientRect();
		if (box.top < port.top && box.bottom > port.top + head.height * 2) {
			const pad = parseFloat(getComputedStyle(scroller).paddingTop) || 0;
			if (head.top < port.top - 1 || head.top > port.top + pad + 1) {
				problems.push(`${name(el)} at ${Math.round(head.top)}px, scrollport top ${Math.round(port.top)}px`);
			}
		}
	}
	return problems;
}
const stickyFailures = [];

let written = 0;
try {
	for (const page of PAGES) {
		for (const scheme of SCHEMES) {
			for (const width of WIDTHS) {
				await browser.setWindowSize(width, 900);
				await browser.url(`http://127.0.0.1:${GALLERY_PORT}/?page=${page}&scheme=${scheme}`);
				// Fonts are cached after the first page, so "fonts loaded" alone can win the race against the
				// module graph; wait for the gallery to have mounted as well.
				await waitUntil(
					() => browser.execute(() => document.fonts.status === 'loaded' && (document.getElementById('gallery')?.childElementCount ?? 0) > 0),
					{ timeout: 15_000 },
				);
				// The gallery scrolls inside `.sheet`; grow the window to the content so one PNG holds it all.
				// Park the pointer in the corner so no row is caught mid-hover by accident.
				await browser.movePointer(1, 1).catch(() => {});
				const height = await browser.execute(() => document.querySelector('.sheet')?.scrollHeight ?? 900);
				await browser.setWindowSize(width, Math.min(Math.max(height, 560), MAX_HEIGHT));
				if (SCROLL) {
					await browser.execute((selector) => document.querySelector(selector)?.scrollIntoView({ block: 'center' }), SCROLL);
				}
				for (const problem of await browser.execute(stickyProblems)) {
					stickyFailures.push(`${page}-${scheme}-${width}: ${problem}`);
				}
				if (HOVER) {
					// Located in the page, then moved to in viewport coordinates: an element-origin pointer
					// move is unreliable under WebKitWebDriver.
					const at = await browser.execute(
						(selector, index) => {
							const box = document.querySelectorAll(selector)[index]?.getBoundingClientRect();
							return box ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : null;
						},
						HOVER[0],
						Number(HOVER[1] ?? 0),
					);
					if (at) await browser.movePointer(at.x, at.y);
				}
				await pause(400);
				const file = join(OUT, `${page}-${scheme}-${width}${HOVER ? '-hover' : ''}${SCROLL ? '-scrolled' : ''}.png`);
				await browser.saveScreenshot(file);
				written += 1;
				console.log(`  ${file.slice(ROOT.length + 1)}${height > MAX_HEIGHT ? ` (clipped at ${MAX_HEIGHT}px of ${height})` : ''}`);
			}
		}
	}
} finally {
	await browser.deleteSession().catch(() => {});
	stopAll();
}
console.log(`gallery: ${written} screenshots`);
if (stickyFailures.length > 0) {
	console.error(`gallery: sticky heads not sticking:\n  ${stickyFailures.join('\n  ')}`);
	process.exitCode = 1;
}
