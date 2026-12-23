/**
 * Moves an overlay out of the screen that opened it, to the end of the document.
 *
 * Any ancestor with a transform, a filter or containment becomes the containing block of every
 * `position: fixed` descendant: while `.tab-panel` had a transform (Phases 56 to 64), a dialog
 * opened from inside a screen was centred on the scrolling panel instead of on the window.
 *
 * The node gets a host of its own rather than going straight into `body`: Svelte removes a block
 * by walking its siblings, and the siblings of a bare node in `body` belong to somebody else.
 */
export function portal(node: HTMLElement): { destroy(): void } {
	const host = document.createElement('div');
	host.dataset.portal = '';
	document.body.append(host);
	host.append(node);
	return {
		destroy() {
			node.remove();
			host.remove();
		}
	};
}
