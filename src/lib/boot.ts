/**
 * Takes the loading screen of `index.html` away once the app behind it is ready.
 *
 * There is one loading screen for the whole start, drawn by `index.html` before any script runs.
 * The app never draws a second copy, so the waves never jump back to their beginning halfway.
 *
 * It stays for `SHOWN_MS` after the shell has been mounted behind it, so the first readings are
 * already in when it appears. Counting from the first paint instead came out half a second short
 * on a real window, which the desktop shows later than the engine paints it. Reopening the window from the tray does not load the
 * page again, so this is seen once per start.
 *
 * Two animation frames pass last: one for Svelte to put the shell in the page, one for the
 * browser to paint it. Only then is nothing left competing with the fade. The timer bounds that
 * wait, because a window the engine does not consider visible may never get a frame at all (seen
 * in headless WebKitGTK), and a loading screen that stays would swallow every click.
 */
export const SHOWN_MS = 3000;

export const FRAMES_LIMIT_MS = 500;

/** The fade is over in 600ms. After this long without its end being announced, it is over anyway. */
export const FADE_LIMIT_MS = 1000;

export function leaveBoot(doc: Document = document): () => void {
	const screen = doc.getElementById('boot-fallback');
	if (!screen) return () => {};

	let first = 0;
	let second = 0;
	let limit = 0;
	let left = false;
	const leave = () => {
		if (left) return;
		left = true;
		window.clearTimeout(limit);
		const gone = () => {
			window.clearTimeout(end);
			screen.remove();
		};
		const end = window.setTimeout(gone, FADE_LIMIT_MS);
		screen.addEventListener('transitionend', (event) => {
			if (event.target === screen && event.propertyName === 'opacity') gone();
		});
		screen.classList.add('boot-leaving');
	};
	const wait = window.setTimeout(() => {
		first = requestAnimationFrame(() => {
			second = requestAnimationFrame(leave);
		});
		limit = window.setTimeout(leave, FRAMES_LIMIT_MS);
	}, SHOWN_MS);

	return () => {
		window.clearTimeout(wait);
		window.clearTimeout(limit);
		cancelAnimationFrame(first);
		cancelAnimationFrame(second);
	};
}
