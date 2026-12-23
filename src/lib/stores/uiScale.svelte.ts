import { getCurrentWebview } from '@tauri-apps/api/webview';

/**
 * How large the interface is drawn.
 *
 * **The webview's own zoom, not a root font size.** A `font-size` trick on `:root` scales
 * anything set in `rem` and leaves everything else exactly where it was: the icons, which are
 * sized in px because that is what the icon set gives us, the sparkline viewBoxes, the fixed
 * grid tracks in every data table, the hairlines. The result is a layout that comes apart as it
 * grows — text overflowing tracks that did not move. `setZoom` scales the whole rendered page,
 * so a table at 125% is the same table.
 *
 * The steps are discrete rather than continuous. A zoom control is used by pressing the shortcut
 * until it looks right, and a stop the user can land on is worth more than the freedom to sit at
 * 1.07 — six steps cover 0.8× to 1.5×, which is the range where this app is still usable.
 *
 * The ends are pinned in two places on purpose: here, and as `MIN_UI_SCALE` / `MAX_UI_SCALE` in
 * `src-tauri/src/preferences.rs`, which clamps what it reads off disk. `tests/phase-21d` asserts
 * both, because if they ever disagree either the end of the range stops being reachable from the
 * keyboard or the stored value stops round-tripping.
 */
export const UI_SCALE_STEPS = [0.8, 0.9, 1.0, 1.1, 1.25, 1.5] as const;

export const MIN_UI_SCALE = UI_SCALE_STEPS[0];
export const MAX_UI_SCALE = UI_SCALE_STEPS[UI_SCALE_STEPS.length - 1];
export const DEFAULT_UI_SCALE = 1.0;

/** The nearest step to `value`, which is how a hand-edited or older stored value is honoured. */
export function nearestStep(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_UI_SCALE;

	return UI_SCALE_STEPS.reduce((best, step) =>
		Math.abs(step - value) < Math.abs(best - value) ? step : best
	);
}

class UiScale {
	/** Where the interface is drawn now. Starts at 1.0 until the stored preference arrives. */
	scale = $state<number>(DEFAULT_UI_SCALE);

	get index(): number {
		return UI_SCALE_STEPS.indexOf(this.scale as (typeof UI_SCALE_STEPS)[number]);
	}

	get canZoomIn(): boolean {
		return this.scale < MAX_UI_SCALE;
	}

	get canZoomOut(): boolean {
		return this.scale > MIN_UI_SCALE;
	}

	/** As a percentage, for the toast that says what just happened. */
	get label(): string {
		return `${Math.round(this.scale * 100)}%`;
	}

	zoomIn(): number {
		return this.apply(UI_SCALE_STEPS[Math.min(this.index + 1, UI_SCALE_STEPS.length - 1)]);
	}

	zoomOut(): number {
		return this.apply(UI_SCALE_STEPS[Math.max(this.index - 1, 0)]);
	}

	reset(): number {
		return this.apply(DEFAULT_UI_SCALE);
	}

	/**
	 * Adopts a value that came from somewhere other than the shortcuts — the stored preference,
	 * in practice. Snapped to a step rather than trusted: a file edited by hand can hold anything,
	 * and the whole point of discrete steps is that `zoomIn` from here lands somewhere predictable.
	 */
	adopt(value: number): number {
		return this.apply(nearestStep(value));
	}

	/**
	 * Sets the zoom and returns what it ended up as, so the caller knows whether anything moved.
	 *
	 * The webview call is fire-and-forget by design. It is missing outside a Tauri window — the
	 * test environment, a browser — and a zoom that could not be applied is not a reason to stop
	 * the app: the state stays consistent and the next launch tries again.
	 */
	private apply(next: number): number {
		this.scale = next;

		try {
			void getCurrentWebview()
				.setZoom(next)
				.catch(() => {
					// See above: nothing here is worth interrupting the user over.
				});
		} catch {
			// `getCurrentWebview()` itself throws when there is no window to ask.
		}

		return next;
	}
}

export const uiScale = new UiScale();

/**
 * Whether a keystroke belongs to whatever the user is typing into.
 *
 * `Ctrl -` in a search field is a hyphen the user meant to type, and a shortcut that eats it
 * would make the field silently lossy — the worst kind of conflict, because nothing on screen
 * explains why the character did not appear.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;

	const tag = target.tagName;
	return (
		tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable === true
	);
}

/**
 * Applies a zoom shortcut, if the event is one.
 *
 * Returns the new scale when it acted and `null` when it did not, which is what tells the caller
 * whether to show the toast — and keeps the decision out of the component.
 *
 * `Ctrl =` is accepted alongside `Ctrl +` because on most layouts `+` is the shifted `=`, and
 * every browser and editor treats the unshifted key as zoom-in for that reason. `metaKey` comes
 * along for the ride: it costs nothing here and is what the same fingers press elsewhere.
 */
export function handleZoomKey(event: KeyboardEvent): number | null {
	if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
	if (isTypingTarget(event.target)) return null;

	switch (event.key) {
		case '+':
		case '=':
			return uiScale.zoomIn();
		case '-':
		case '_':
			return uiScale.zoomOut();
		case '0':
			return uiScale.reset();
		default:
			return null;
	}
}
