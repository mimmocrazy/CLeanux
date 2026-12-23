/**
 * A JS-callable counterpart to the CSS `--ease-standard: cubic-bezier(0.2, 0, 0, 1)` token
 * (`app.css`), for the one place that token can't reach: the `easing` option of a Svelte
 * `transition:`/`in:`/`out:` directive, which wants a `(t: number) => number` function, not a
 * CSS string. Before Phase 27 this gap was papered over with `svelte/easing`'s `cubicOut` —
 * a different, uncatalogued curve — so a component animated by Svelte and a sibling animated by
 * plain CSS `transition` were quietly running two different motion languages. Import
 * `easeStandard` here instead of reaching for `svelte/easing` again.
 */

function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
	// The standard Newton-Raphson solve for a CSS `cubic-bezier()` curve: `t` (the transition's
	// progress, 0..1) plays the role of the bezier's own `x`, and this hunts for the parametric
	// input that produces it before reading off the matching `y`. Same technique browsers' CSS
	// engines use internally — kept local rather than pulled in as a dependency because it's a
	// few lines of well-understood math, not a library's worth of surface area.
	const cx = 3 * x1;
	const bx = 3 * (x2 - x1) - cx;
	const ax = 1 - cx - bx;

	const cy = 3 * y1;
	const by = 3 * (y2 - y1) - cy;
	const ay = 1 - cy - by;

	function sampleX(t: number) {
		return ((ax * t + bx) * t + cx) * t;
	}
	function sampleY(t: number) {
		return ((ay * t + by) * t + cy) * t;
	}
	function sampleDerivativeX(t: number) {
		return (3 * ax * t + 2 * bx) * t + cx;
	}

	function solveForT(x: number) {
		let t = x;
		for (let i = 0; i < 8; i++) {
			const dx = sampleX(t) - x;
			if (Math.abs(dx) < 1e-6) return t;
			const derivative = sampleDerivativeX(t);
			if (Math.abs(derivative) < 1e-6) break;
			t -= dx / derivative;
		}
		// Newton-Raphson can stall on a flat derivative; bisection always converges, just slower,
		// so it is the fallback rather than the default.
		let lo = 0;
		let hi = 1;
		t = x;
		while (lo < hi) {
			const currentX = sampleX(t);
			if (Math.abs(currentX - x) < 1e-6) return t;
			if (currentX > x) hi = t;
			else lo = t;
			t = (hi + lo) / 2;
		}
		return t;
	}

	return (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : sampleY(solveForT(x)));
}

/** JS equivalent of `--ease-standard` (`cubic-bezier(0.2, 0, 0, 1)`) for Svelte transitions. */
export const easeStandard = cubicBezier(0.2, 0, 0, 1);

/**
 * JS mirrors of `--motion-fast` / `--motion-base` / `--motion-slow` (`app.css`), for the same
 * reason `easeStandard` exists: a Svelte transition's `duration`/`delay` take a plain number of
 * milliseconds, not a CSS custom property. There is no way to read a CSS variable's value into
 * JS without a DOM round trip, so these three numbers are kept in sync with `app.css` by hand —
 * if the token values there ever change, update these too.
 */
export const MOTION_FAST = 120;
export const MOTION_BASE = 180;
export const MOTION_SLOW = 260;
