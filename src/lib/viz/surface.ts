/**
 * Phase 64 — what a canvas picture needs from the page around it: to be told when its box changes
 * size and when the colours do.
 */

/** Colours change with the scheme (an attribute on `<html>`, or the system's own preference) and
 *  the picture's lettering once more, when the interface font arrives. */
export function watchColors(onColors: () => void): () => void {
	let gone = false;
	const scheme = new MutationObserver(onColors);
	scheme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-scheme'] });
	const system = window.matchMedia?.('(prefers-color-scheme: light)');
	system?.addEventListener?.('change', onColors);
	void document.fonts?.ready.then(() => {
		// The font can arrive after the picture has gone.
		if (!gone) onColors();
	});
	return () => {
		gone = true;
		scheme.disconnect();
		system?.removeEventListener?.('change', onColors);
	};
}

export function watchSurface(host: HTMLElement, onSize: () => void, onColors: () => void): () => void {
	const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onSize);
	resized?.observe(host);
	const unwatch = watchColors(onColors);
	return () => {
		resized?.disconnect();
		unwatch();
	};
}
