// Below this, a stalled round-trip is noise. Above it, it's the same symptom the OS's
// "not responding" watchdog reacts to: the webview's own thread isn't pumping.
const POLL_INTERVAL_MS = 150;
const MAX_ROUND_TRIP_MS = 750;
const MAX_ACTION_MS = 30_000;

// `button.click()` resolves once WebDriver has dispatched the click — not once the app's
// internal `await invoke(...)` resolves. The persistent header button reports aria-busy
// for the whole read, even when the previous scan is still displayed.
//
// The click itself is dispatched in-page (`element.click()` via `browser.execute`) rather
// than through WebDriver's native pointer-coordinate click. Under this WebKitGTK/
// tauri-driver/xvfb combination, the native click was empirically observed (investigation
// in performance-hangs.spec.ts's git history) to land on the row physically above its
// target once a handful of prior clicks have landed in the same session — a coordinate
// bug in the automation stack, not in the app. Dispatching through the DOM's own event
// system sidesteps WebDriver's pointer translation entirely and was confirmed reliable.
/**
 * @param {Awaited<ReturnType<typeof import('./webdriver.mjs').startSession>>} browser
 * @param {Record<string, string>} button
 * @param {{maxRoundTripMs?: number}} options
 */
export async function clickAndAssertResponsive(browser, button, options = {}) {
	const maxRoundTripMs = options.maxRoundTripMs ?? MAX_ROUND_TRIP_MS;

	await browser.execute((el) => el.click(), button);

	const roundTrips = [];
	const start = performance.now();

	while (performance.now() - start < MAX_ACTION_MS) {
		const pollStart = performance.now();
		const busy = await browser.execute((el) => el.getAttribute('aria-busy'), button);
		const roundTripMs = performance.now() - pollStart;
		roundTrips.push(roundTripMs);

		if (roundTripMs > maxRoundTripMs) {
			throw new Error(
				`renderer stalled for ${roundTripMs}ms while the action was in flight ` +
					`(limit ${maxRoundTripMs}ms) — this is what the OS's "not responding" watchdog would also see`,
			);
		}

		if (busy !== 'true' && busy !== 'false') {
			throw new Error('Refresh button lost its aria-busy state');
		}
		if (busy === 'false') {
			return { actionDurationMs: performance.now() - start, roundTrips };
		}

		await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
	}

	throw new Error(`action did not finish within ${MAX_ACTION_MS}ms`);
}
