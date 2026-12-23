/**
 * Phase 21D — the interface zoom.
 *
 * There is no settings screen for this. The shortcuts and the persisted preference *are* the
 * feature, which means every guard has to be in the code rather than in a UI that would explain
 * itself: the range is clamped at both ends, `Ctrl 0` always returns to 1.0, and a keystroke
 * aimed at a text field is never stolen.
 *
 * That last one is the interesting failure. `Ctrl -` inside a search box is a hyphen the user
 * meant to type; a shortcut that eats it makes the field silently lossy, and nothing on screen
 * would explain why the character never appeared.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const setZoom = vi.fn(() => Promise.resolve());
vi.mock('@tauri-apps/api/webview', () => ({
	getCurrentWebview: () => ({ setZoom })
}));

const {
	DEFAULT_UI_SCALE,
	MAX_UI_SCALE,
	MIN_UI_SCALE,
	UI_SCALE_STEPS,
	handleZoomKey,
	isTypingTarget,
	nearestStep,
	uiScale
} = await import('../../src/lib/stores/uiScale.svelte');

/** A keystroke as the window sees it, with a target that is not a text field unless asked. */
function key(name: string, init: Partial<KeyboardEventInit> & { target?: Element } = {}) {
	const { target, ...rest } = init;
	const event = new KeyboardEvent('keydown', { ctrlKey: true, key: name, ...rest });
	Object.defineProperty(event, 'target', { value: target ?? document.body });
	return event;
}

beforeEach(() => {
	setZoom.mockClear();
	// The store is a module-level singleton, exactly like `toasts`, so each test starts it over.
	uiScale.reset();
	setZoom.mockClear();
});

// -------------------------------------------------------------------------------- the steps

describe('the scale moves one step at a time', () => {
	it('starts where the desktop already was', () => {
		expect(DEFAULT_UI_SCALE).toBe(1);
		expect(uiScale.scale).toBe(1);
	});

	it('walks up through every step and no value in between', () => {
		const seen = [uiScale.scale];
		for (let i = 0; i < 10; i += 1) seen.push(uiScale.zoomIn());

		expect([...new Set(seen)]).toEqual([1, 1.1, 1.25, 1.5]);
	});

	it('walks back down through the same ones', () => {
		const seen = [uiScale.scale];
		for (let i = 0; i < 10; i += 1) seen.push(uiScale.zoomOut());

		expect([...new Set(seen)]).toEqual([1, 0.9, 0.8]);
	});

	it('clamps at the top rather than running off the end', () => {
		for (let i = 0; i < 20; i += 1) uiScale.zoomIn();

		expect(uiScale.scale).toBe(MAX_UI_SCALE);
		expect(uiScale.canZoomIn).toBe(false);
		expect(uiScale.canZoomOut).toBe(true);
	});

	it('clamps at the bottom, which is the end that matters', () => {
		// Too small is worse than too large: at 0.3 the shortcut that would undo it is unreadable.
		for (let i = 0; i < 20; i += 1) uiScale.zoomOut();

		expect(uiScale.scale).toBe(MIN_UI_SCALE);
		expect(uiScale.canZoomOut).toBe(false);
	});

	it('returns to 1.0 from either direction', () => {
		uiScale.zoomIn();
		uiScale.zoomIn();
		expect(uiScale.reset()).toBe(1);

		uiScale.zoomOut();
		expect(uiScale.reset()).toBe(1);
	});

	it('says where it is in words a toast can use', () => {
		uiScale.zoomIn();
		expect(uiScale.label).toBe('110%');

		uiScale.zoomIn();
		expect(uiScale.label).toBe('125%');
	});
});

// ------------------------------------------------------------------------------ the shortcuts

describe('the shortcuts', () => {
	it('zooms in on Ctrl + and on Ctrl =', () => {
		expect(handleZoomKey(key('+'))).toBe(1.1);
		uiScale.reset();

		// `+` is the shifted `=` on most layouts, which is why every browser accepts the
		// unshifted key too — and why a user who never presses Shift still expects it to work.
		expect(handleZoomKey(key('='))).toBe(1.1);
	});

	it('zooms out on Ctrl -', () => {
		expect(handleZoomKey(key('-'))).toBe(0.9);
	});

	it('resets on Ctrl 0', () => {
		uiScale.zoomIn();
		uiScale.zoomIn();

		expect(handleZoomKey(key('0'))).toBe(1);
	});

	it('ignores the same keys without a modifier', () => {
		expect(handleZoomKey(key('+', { ctrlKey: false }))).toBeNull();
		expect(handleZoomKey(key('-', { ctrlKey: false }))).toBeNull();
		expect(uiScale.scale).toBe(1);
	});

	it('ignores Ctrl Alt +, which belongs to the desktop', () => {
		expect(handleZoomKey(key('+', { altKey: true }))).toBeNull();
	});

	it('leaves every other Ctrl chord alone', () => {
		for (const name of ['a', 'c', 'v', 'f', 'w', 'Tab', 'ArrowUp']) {
			expect(handleZoomKey(key(name))).toBeNull();
		}
		expect(uiScale.scale).toBe(1);
	});

	it('reports null when it did nothing, so the caller knows not to announce anything', () => {
		expect(handleZoomKey(key('q'))).toBeNull();
		expect(setZoom).not.toHaveBeenCalled();
	});
});

// -------------------------------------------------------------------------- not while typing

describe('a keystroke aimed at a field is left to the field', () => {
	it.each(['input', 'textarea', 'select'])('ignores Ctrl - inside a %s', (tag) => {
		const field = document.createElement(tag);
		document.body.appendChild(field);

		expect(handleZoomKey(key('-', { target: field }))).toBeNull();
		expect(uiScale.scale).toBe(1);

		field.remove();
	});

	it('ignores a contenteditable too', () => {
		const editable = document.createElement('div');
		editable.contentEditable = 'true';
		// jsdom does not compute `isContentEditable` from the attribute.
		Object.defineProperty(editable, 'isContentEditable', { value: true });

		expect(handleZoomKey(key('-', { target: editable }))).toBeNull();
	});

	it('still zooms when the focus is on a button', () => {
		const button = document.createElement('button');
		document.body.appendChild(button);

		expect(handleZoomKey(key('+', { target: button }))).toBe(1.1);

		button.remove();
	});

	it('recognises a field without being handed one', () => {
		expect(isTypingTarget(document.createElement('input'))).toBe(true);
		expect(isTypingTarget(document.createElement('div'))).toBe(false);
		expect(isTypingTarget(null)).toBe(false);
	});
});

// ---------------------------------------------------------------- what comes back from disk

describe('a stored value is snapped to a step rather than trusted', () => {
	it('adopts a value the shortcuts could have produced', () => {
		expect(uiScale.adopt(1.25)).toBe(1.25);
	});

	it('snaps a value between two steps to the nearer one', () => {
		// The preferences file is hand-editable, and the point of discrete steps is that zooming
		// in from wherever you are lands somewhere predictable.
		expect(uiScale.adopt(1.2)).toBe(1.25);
		expect(uiScale.adopt(1.03)).toBe(1);
	});

	it('clamps a value from outside the range', () => {
		expect(uiScale.adopt(0.01)).toBe(MIN_UI_SCALE);
		expect(uiScale.adopt(40)).toBe(MAX_UI_SCALE);
	});

	it('replaces a value that is not a number', () => {
		// Replaced, not clamped, and the same on both sides of the IPC boundary: `sane_ui_scale`
		// in `src-tauri/src/preferences.rs` sends every non-finite value to 1.0 as well. Infinity
		// is not "as large as possible" — it is a value that carries no intent, and the default
		// is the honest answer to that.
		for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
			expect(uiScale.adopt(value)).toBe(DEFAULT_UI_SCALE);
		}
		expect(nearestStep(Number.NaN)).toBe(DEFAULT_UI_SCALE);
	});

	it('keeps stepping normally after adopting', () => {
		uiScale.adopt(0.87);

		expect(uiScale.scale).toBe(0.9);
		expect(uiScale.zoomIn()).toBe(1);
	});

	it('agrees with the bounds the backend clamps to', () => {
		// `MIN_UI_SCALE` / `MAX_UI_SCALE` are pinned in `src-tauri/src/preferences.rs` as well.
		// If the two ever disagree, either the end of the range stops being reachable from the
		// keyboard or the stored value stops round-tripping.
		expect(MIN_UI_SCALE).toBe(0.8);
		expect(MAX_UI_SCALE).toBe(1.5);
		expect(UI_SCALE_STEPS).toEqual([0.8, 0.9, 1.0, 1.1, 1.25, 1.5]);
	});
});

// ------------------------------------------------------------------------------- the webview

describe('the webview is the thing that actually zooms', () => {
	it('asks it for every change', () => {
		uiScale.zoomIn();
		uiScale.zoomOut();
		uiScale.reset();

		expect(setZoom.mock.calls).toEqual([[1.1], [1], [1]]);
	});

	it('scales the whole page rather than a root font size', () => {
		// The distinction this feature exists on. A `font-size` trick on `:root` scales what is
		// set in `rem` and leaves px icons, SVG viewBoxes and fixed grid tracks exactly where
		// they were — a layout that comes apart as it grows. Nothing here writes a style.
		uiScale.zoomIn();

		expect(document.documentElement.style.fontSize).toBe('');
		expect(setZoom).toHaveBeenCalledWith(1.1);
	});

	it('keeps its own state when the webview refuses', async () => {
		setZoom.mockRejectedValueOnce(new Error('no window'));

		expect(uiScale.zoomIn()).toBe(1.1);
		await Promise.resolve();

		// A zoom that could not be applied is not a reason to stop: the state stays consistent and
		// the next launch tries again from the stored preference.
		expect(uiScale.scale).toBe(1.1);
	});
});
