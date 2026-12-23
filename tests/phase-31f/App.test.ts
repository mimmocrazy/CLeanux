/**
 * Phase 31F, item 1 — the "C L e a n u x i n g . ." loader was originally built for the app's
 * own boot: the gap between the window opening and the first real paint, so the window is never
 * live and blank while `load_preferences` is still in flight. It had ended up confined to
 * Applications' own list fetch instead. This adds it back at the top level, gated on the same
 * `preferencesLoaded` flag `onMount` already sets once `load_preferences` resolves or fails.
 *
 * Phase 32 decoupled the loading screen's removal from the preferences themselves, and Phase 64
 * left a single one, drawn by `index.html`: the tests put it in the page the way that file does
 * (`tests/phase-32/BootLoaderHandoff.test.ts` covers how it leaves).
 */
import { render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { SHOWN_MS } from '../../src/lib/boot';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		minimize: vi.fn(),
		toggleMaximize: vi.fn(),
		close: vi.fn(),
		isMaximized: vi.fn().mockResolvedValue(false),
		onResized: vi.fn().mockResolvedValue(vi.fn())
	})
}));

function preferences() {
	return {
		refresh_seconds: 0,
		sort_column: 'memory',
		sort_descending: true,
		show_system: false,
		system_overrides: {},
		onboarding_completed: true,
		ui_scale: 1.0,
		vitals_poll_ms: 5000,
		big_files_min_size_bytes: 100 * 1024 * 1024
	};
}

async function settle() {
	await vi.advanceTimersByTimeAsync(0);
}

/** The loading screen of `index.html`, which is in the page before the app is. */
function bootScreen(): HTMLElement {
	const screen = document.createElement('div');
	screen.id = 'boot-fallback';
	screen.setAttribute('role', 'status');
	screen.setAttribute('aria-label', 'Starting CLeanux');
	document.body.append(screen);
	return screen;
}

/** Past the least time on screen and the two frames after it, then the `transitionend` jsdom never fires on its own. */
async function finishBootFade() {
	await vi.advanceTimersByTimeAsync(SHOWN_MS + 50);
	document
		.getElementById('boot-fallback')
		?.dispatchEvent(new TransitionEvent('transitionend', { propertyName: 'opacity' }));
	await settle();
}

beforeEach(() => {
	vi.useFakeTimers();
	invoke.mockReset();
	bootScreen();
});

afterEach(() => {
	vi.useRealTimers();
	document.getElementById('boot-fallback')?.remove();
});

describe('App (Phase 31F): full-screen boot loader', () => {
	it('shows the boot loader, not the shell, before load_preferences resolves', () => {
		let resolvePreferences: (value: ReturnType<typeof preferences>) => void = () => {};
		invoke.mockImplementation((command: string) => {
			if (command === 'load_preferences') {
				return new Promise((resolve) => {
					resolvePreferences = resolve;
				});
			}
			return Promise.resolve(null);
		});

		render(App);

		expect(screen.getByRole('status', { name: 'Starting CLeanux' })).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'Home' })).not.toBeInTheDocument();

		// Cleans up the still-pending promise so it cannot resolve into a later test's render.
		resolvePreferences(preferences());
	});

	it('shows the real shell once preferences have loaded, loader gone once its own fade ends', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'load_preferences') return Promise.resolve(preferences());
			return Promise.resolve(null);
		});

		render(App);
		await settle();

		// The shell mounts the instant preferences resolve — it no longer waits on the loader's
		// own fade, which is the whole point of the Phase 32 hand-off fix.
		expect(screen.getByRole('heading', { name: 'Home' })).toBeInTheDocument();
		// But the loader has not left yet: its removal is decoupled from the shell mounting now.
		expect(screen.getByRole('status', { name: 'Starting CLeanux' })).toBeInTheDocument();

		await finishBootFade();

		expect(screen.queryByRole('status', { name: 'Starting CLeanux' })).not.toBeInTheDocument();
	});

	it('shows the real shell even when load_preferences rejects — defaults are fine', async () => {
		invoke.mockImplementation((command: string) => {
			if (command === 'load_preferences') return Promise.reject(new Error('no preferences yet'));
			return Promise.resolve(null);
		});

		render(App);
		await settle();
		await finishBootFade();

		expect(screen.getByRole('heading', { name: 'Home' })).toBeInTheDocument();
		expect(screen.queryByRole('status', { name: 'Starting CLeanux' })).not.toBeInTheDocument();
	});
});
