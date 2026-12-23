/**
 * Phase 13, Step 1 — custom titlebar (client-side decorations).
 *
 * `@tauri-apps/api/window` is mocked rather than `@tauri-apps/api/core`'s `invoke`:
 * the window API calls its own Tauri-generated commands directly, bypassing `invoke`.
 *
 * Phase 39B moved the *ownership* of "is the window maximised" out of this component and into
 * `stores/windowChrome.svelte.ts`, because the corner radius, the drop shadow and the resize
 * handles all read the same fact now and must not disagree by a frame. The behaviour these tests
 * describe is unchanged — the same three buttons, the same window API calls, the same relabelling
 * — so the assertions stand as written; what changed is that the test has to start the watch
 * `App.svelte` starts in production, instead of getting it for free from rendering the titlebar.
 */
import { render, screen, waitFor } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Titlebar from '../../src/lib/Titlebar.svelte';
import { windowChrome } from '../../src/lib/stores/windowChrome.svelte';

const minimize = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const toggleMaximize = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const close = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const isMaximized = vi.hoisted(() => vi.fn().mockResolvedValue(false));
const onResized = vi.hoisted(() => vi.fn().mockResolvedValue(vi.fn()));

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ minimize, toggleMaximize, close, isMaximized, onResized })
}));

describe('Titlebar', () => {
	// The store is a module singleton, so it carries state between tests in this file the way it
	// carries it between views in the app. Stopped and reset to `false` around every test.
	let stopWatching: (() => void) | null = null;

	beforeEach(async () => {
		minimize.mockClear();
		toggleMaximize.mockClear();
		close.mockClear();
		isMaximized.mockClear().mockResolvedValue(false);
		onResized.mockClear().mockResolvedValue(vi.fn());
		await windowChrome.refresh();
		isMaximized.mockClear();
	});

	afterEach(() => {
		stopWatching?.();
		stopWatching = null;
	});

	/** What `App.svelte` does on mount; the titlebar only reads the result. */
	const watch = () => {
		stopWatching = windowChrome.watch();
	};

	it('marks the drag region but not the buttons', async () => {
		render(Titlebar);
		watch();
		await waitFor(() => expect(isMaximized).toHaveBeenCalled());

		const dragRegion = document.querySelector('[data-tauri-drag-region]');
		expect(dragRegion).not.toBeNull();

		for (const button of screen.getAllByRole('button')) {
			expect(button).not.toHaveAttribute('data-tauri-drag-region');
		}
	});

	it('minimizes, toggles maximize, and closes through the window API', async () => {
		render(Titlebar);
		watch();
		await waitFor(() => expect(isMaximized).toHaveBeenCalled());

		await fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
		expect(minimize).toHaveBeenCalledOnce();

		await fireEvent.click(screen.getByRole('button', { name: 'Maximize' }));
		expect(toggleMaximize).toHaveBeenCalledOnce();

		await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
		expect(close).toHaveBeenCalledOnce();
	});

	it('relabels the maximize button once the window reports itself maximized', async () => {
		isMaximized.mockResolvedValue(true);
		render(Titlebar);
		watch();

		expect(await screen.findByRole('button', { name: 'Restore' })).toBeInTheDocument();
	});

	it('re-checks maximized state when the window is resized externally', async () => {
		render(Titlebar);
		watch();
		await waitFor(() => expect(onResized).toHaveBeenCalled());

		isMaximized.mockResolvedValue(true);
		const onResizedHandler = onResized.mock.calls[0][0] as () => void;
		await onResizedHandler();

		expect(await screen.findByRole('button', { name: 'Restore' })).toBeInTheDocument();
	});
});
