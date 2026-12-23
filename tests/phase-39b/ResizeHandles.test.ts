/**
 * Phase 39B — resizing the window from any edge, not just the two that happened to work.
 *
 * The developer's report: "provando a ridurre me la fa ridurre solo orizziontalmente, ne
 * verticalmente e ne dagli angoli … prendere il bordo della finestra per ridimensionarla è
 * impossibile, tipo devi beccare il pixel giusto."
 *
 * Both halves of that have the same root cause. With `decorations: false` the only resize the
 * window had was the one tao synthesises for undecorated windows: on a GTK `button-press-event`
 * it hit-tests a band of `scale_factor * 5` px around the edge (tao 0.35.3,
 * `src/platform_impl/linux/event_loop.rs:495-555`). Five logical pixels is the "right pixel" the
 * developer was hunting for. And that press only reaches tao if nothing inside the webview
 * consumed it first — which is exactly why the axes behaved differently rather than uniformly
 * badly. Left and right edges land on bare canvas (the rail's margin, the content column's
 * padding) and worked; the top edge is `data-tauri-drag-region`, so it started a *move*; the
 * bottom edge and all four corners land inside `.content`, a scroll container that swallows the
 * press, so they did nothing at all.
 *
 * So the app draws its own border: eight handles above everything, in the transparent margin the
 * shadow lives in, each starting a real window-manager resize drag via
 * `startResizeDragging(direction)`. Nothing below them can swallow the press, and widening the
 * grab area costs the interface no space because those pixels were never the interface.
 *
 * They are `aria-hidden` with no keyboard path on purpose: they stand in for a window frame, and
 * resizing without a pointer belongs to the window manager's own shortcuts, which this app
 * neither has nor should intercept.
 */
import { render } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ResizeHandles from '../../src/lib/ResizeHandles.svelte';
import { windowChrome } from '../../src/lib/stores/windowChrome.svelte';

const startResizeDragging = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const isMaximized = vi.hoisted(() => vi.fn().mockResolvedValue(false));
const onResized = vi.hoisted(() => vi.fn().mockResolvedValue(vi.fn()));

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ startResizeDragging, isMaximized, onResized })
}));

const SOURCE = readFileSync(
	resolve(__dirname, '../../src/lib/ResizeHandles.svelte'),
	'utf8'
).replace(/\/\*[\s\S]*?\*\//g, '');

/** The eight directions, in the order `startResizeDragging` names them. */
const DIRECTIONS = [
	'North',
	'South',
	'East',
	'West',
	'NorthWest',
	'NorthEast',
	'SouthWest',
	'SouthEast'
] as const;

const handles = () => Array.from(document.querySelectorAll<HTMLElement>('[data-resize]'));

describe('ResizeHandles', () => {
	beforeEach(async () => {
		startResizeDragging.mockClear().mockResolvedValue(undefined);
		isMaximized.mockClear().mockResolvedValue(false);
		onResized.mockClear().mockResolvedValue(vi.fn());
		await windowChrome.refresh();
	});

	afterEach(async () => {
		isMaximized.mockResolvedValue(false);
		await windowChrome.refresh();
	});

	it('covers all eight directions', () => {
		render(ResizeHandles);

		expect(handles().map((handle) => handle.dataset.resize).sort()).toEqual(
			[...DIRECTIONS].sort()
		);
	});

	it('hides every handle from assistive technology', () => {
		render(ResizeHandles);

		for (const handle of handles()) {
			expect(handle).toHaveAttribute('aria-hidden', 'true');
			// No role, no tabindex: a window frame is not a control.
			expect(handle).not.toHaveAttribute('role');
			expect(handle).not.toHaveAttribute('tabindex');
		}
	});

	it('starts a real resize drag in the direction of the handle pressed', async () => {
		render(ResizeHandles);

		for (const direction of DIRECTIONS) {
			startResizeDragging.mockClear();
			const handle = handles().find((element) => element.dataset.resize === direction);
			expect(handle, `no handle for ${direction}`).toBeDefined();

			await fireEvent.mouseDown(handle as HTMLElement, { button: 0 });

			expect(startResizeDragging).toHaveBeenCalledOnce();
			expect(startResizeDragging).toHaveBeenCalledWith(direction);
		}
	});

	it('ignores anything but the primary button', async () => {
		render(ResizeHandles);

		// A right-click near the edge is a context menu, not a resize.
		await fireEvent.mouseDown(handles()[0], { button: 2 });
		await fireEvent.mouseDown(handles()[0], { button: 1 });

		expect(startResizeDragging).not.toHaveBeenCalled();
	});

	it('renders nothing while the window is maximized', async () => {
		isMaximized.mockResolvedValue(true);
		await windowChrome.refresh();

		render(ResizeHandles);

		// The transparent margin is zero there, so a handle would sit over the interface — and a
		// window manager will not resize a maximized window in any case.
		expect(handles()).toHaveLength(0);
	});

	it('is not derailed by a window manager that refuses the drag', async () => {
		// Nothing to tell the user when this happens: the window simply does not move, which is
		// what they can already see. What must not happen is an unhandled rejection.
		startResizeDragging.mockRejectedValue(new Error('refused'));
		render(ResizeHandles);

		await fireEvent.mouseDown(handles()[0], { button: 0 });
		await Promise.resolve();

		expect(startResizeDragging).toHaveBeenCalledOnce();
		expect(handles()).toHaveLength(8);
	});

	describe('the CSS a jsdom render cannot see', () => {
		it('sits above every overlay in the app, including the boot loader', () => {
			// The window is resizable while it is still starting. `#boot-fallback` is 99999.
			const zIndexes = Array.from(SOURCE.matchAll(/z-index:\s*(\d+)\s*;/g)).map((match) =>
				Number(match[1])
			);
			expect(zIndexes.length).toBeGreaterThan(0);
			for (const value of zIndexes) expect(value).toBeGreaterThan(99999);
		});

		it('is thicker than tao’s own 5px hit-test band', () => {
			// `--thickness` is derived from `--window-inset` rather than hardcoded, so the grab
			// area and the transparent margin can never drift apart.
			expect(SOURCE).toMatch(/--thickness:\s*calc\(var\(--window-inset\)\s*\+\s*\d+px\)/);
			expect(SOURCE).toMatch(/--corner:\s*calc\(var\(--window-inset\)\s*\+\s*\d+px\)/);
		});

		it('offers the right cursor on each axis', () => {
			expect(SOURCE).toMatch(/cursor:\s*ns-resize/);
			expect(SOURCE).toMatch(/cursor:\s*ew-resize/);
			expect(SOURCE).toMatch(/cursor:\s*nwse-resize/);
			expect(SOURCE).toMatch(/cursor:\s*nesw-resize/);
		});
	});
});
