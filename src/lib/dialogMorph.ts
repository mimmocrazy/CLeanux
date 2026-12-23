import type { TransitionConfig } from 'svelte/transition';
import { easeStandard } from './motion';
import { clamp, reducedMotion, smooth, springEasing } from './spring';

/**
 * Phase 64 — a confirmation opens out of the control that asked for it, and goes back into it.
 *
 * The dialog is two layers: a sheet (surface and shadow) and its content. The sheet starts as the
 * control's own rectangle and grows into the dialog's; the content is clipped to it and appears
 * once there is room to read it. Nothing is scaled, so text is never seen stretched.
 */

const OPEN_MS = 480;
const CLOSE_MS = 210;
/** A press older than this did not open the dialog: something else did. */
const RECENT_MS = 1500;

let pressed: { element: Element; at: number } | null = null;

if (typeof window !== 'undefined') {
	// WebKit does not always focus a button that is clicked, so `activeElement` alone is not enough.
	window.addEventListener(
		'pointerdown',
		(event) => {
			const element = event.target instanceof Element ? event.target.closest('[data-dialog-origin], button') : null;
			pressed = element ? { element, at: performance.now() } : null;
		},
		{ capture: true, passive: true }
	);
}

/** The control a dialog opening now should come out of, or nothing when there is none on screen. */
export function dialogOrigin(): HTMLElement | null {
	const recent = pressed && performance.now() - pressed.at < RECENT_MS ? pressed.element : null;
	const from = recent?.isConnected ? recent : document.activeElement;
	const element = from?.closest<HTMLElement>('[data-dialog-origin], button') ?? null;
	if (!element) return null;
	const box = element.getBoundingClientRect();
	return box.width > 0 && box.height > 0 ? element : null;
}

/**
 * Transition for the dialog element. `[data-sheet]` and `[data-content]` inside it are the two
 * layers. With no origin (opened by a shortcut, or its control has gone) it rises a little.
 */
export function morph(node: HTMLElement, { origin }: { origin: HTMLElement | null }) {
	const sheet = node.querySelector<HTMLElement>('[data-sheet]');
	const content = node.querySelector<HTMLElement>('[data-content]');

	return ({ direction }: { direction: 'in' | 'out' } = { direction: 'in' }): TransitionConfig => {
		if (reducedMotion() || !sheet || !content) return { duration: 0 };
		const opening = direction === 'in';
		const to = node.getBoundingClientRect();
		const from = origin?.isConnected ? origin.getBoundingClientRect() : null;
		const linked = from !== null && from.width > 0 && to.width > 0;
		const dx = linked ? from.left + from.width / 2 - (to.left + to.width / 2) : 0;
		const dy = linked ? from.top + from.height / 2 - (to.top + to.height / 2) : 28;
		const ix = linked ? (to.width - from.width) / 2 : to.width * 0.03;
		const iy = linked ? (to.height - from.height) / 2 : to.height * 0.03;
		const radius = parseFloat(getComputedStyle(sheet).borderTopLeftRadius) || 0;
		const radiusFrom = linked ? Math.min(from.height / 2, 20) : radius;
		// A whole capsule becomes the dialog; a button in a row stays where it was.
		const whole = origin?.hasAttribute('data-dialog-origin') ?? false;

		return {
			duration: opening ? OPEN_MS : CLOSE_MS,
			easing: opening ? springEasing(0.84, 1.3) : easeStandard,
			tick: (t, u) => {
				if (u === 0) {
					node.style.transform = sheet.style.inset = sheet.style.borderRadius = '';
					content.style.clipPath = content.style.opacity = sheet.style.opacity = '';
					return;
				}
				const r = radius + (radiusFrom - radius) * clamp(u);
				node.style.transform = `translate(${dx * u}px, ${dy * u}px)`;
				sheet.style.inset = `${iy * u}px ${ix * u}px`;
				sheet.style.borderRadius = `${r}px`;
				sheet.style.opacity = String(whole ? 1 : smooth(t, 0, 0.18));
				content.style.clipPath = `inset(${Math.max(0, iy * u)}px ${Math.max(0, ix * u)}px round ${r}px)`;
				content.style.opacity = String(smooth(t, opening ? 0.3 : 0.45, 0.95));
			}
		};
	};
}
