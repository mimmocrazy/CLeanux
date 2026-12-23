import type { Attachment } from 'svelte/attachments';

/**
 * Phase 61D.3 — reports an element's content width as it changes, for a chart that draws at
 * the width it actually has instead of stretching a nominal one.
 *
 * An attachment rather than `bind:clientWidth` so it can stand down where `ResizeObserver` does
 * not exist (a test DOM): the chart then keeps its nominal width, which is what it drew before.
 */
export function measureWidth(onWidth: (width: number) => void): Attachment<HTMLElement> {
	return (node) => {
		if (typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(([entry]) => onWidth(entry.contentRect.width));
		observer.observe(node);
		return () => observer.disconnect();
	};
}
