/**
 * Phase 32 — the loading screen leaves without a stutter.
 *
 * Mounting the shell and fading the loader used to land in the same flush, and the work of the
 * first visibly stalled the second. So the shell mounts behind a still-opaque screen, two
 * animation frames pass (one for the DOM, one for the paint), and only then does a plain CSS
 * opacity transition start; the screen leaves the page when that transition ends.
 *
 * Phase 64 kept that order and dropped the second loader: `#boot-fallback` of `index.html` is
 * now the only one, taken away by `src/lib/boot.ts` after `SHOWN_MS` at least. jsdom runs no transitions, so the tests
 * dispatch the `transitionend` themselves.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.svelte';
import { FADE_LIMIT_MS, FRAMES_LIMIT_MS, SHOWN_MS } from '../../src/lib/boot';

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
const boot = () => document.getElementById('boot-fallback');

function endOf(propertyName: string, target: Element = boot()!) {
	target.dispatchEvent(new TransitionEvent('transitionend', { propertyName, bubbles: true }));
}

beforeEach(() => {
	vi.useFakeTimers();
	const page = document.createElement('div');
	page.id = 'boot-fallback';
	page.innerHTML = '<div class="boot-word"></div>';
	document.body.append(page);
	invoke.mockReset();
	invoke.mockImplementation((command: string) => {
		if (command === 'load_preferences') return Promise.resolve(preferences());
		return Promise.resolve(null);
	});
});

afterEach(() => {
	vi.useRealTimers();
	boot()?.remove();
});

describe('the shell mounts before the loading screen leaves', () => {
	it('mounts the shell as soon as preferences resolve, with the screen still whole', async () => {
		render(App);
		await settle();
		expect(screen.getByRole('heading', { name: 'Home' })).toBeInTheDocument();
		expect(boot()).not.toBeNull();
		expect(boot()).not.toHaveClass('boot-leaving');
	});

	it('starts leaving after two animation frames, still in the page at that point', async () => {
		render(App);
		await settle();
		await vi.advanceTimersByTimeAsync(SHOWN_MS + 50);
		expect(boot()).toHaveClass('boot-leaving');
	});

	it('ignores the end of any transition but its own fade', async () => {
		render(App);
		await settle();
		await vi.advanceTimersByTimeAsync(SHOWN_MS + 50);
		endOf('transform');
		endOf('opacity', boot()!.querySelector('.boot-word')!);
		expect(boot()).not.toBeNull();
	});

	it('is removed when its own fade ends', async () => {
		render(App);
		await settle();
		await vi.advanceTimersByTimeAsync(SHOWN_MS + 50);
		endOf('opacity');
		expect(boot()).toBeNull();
	});

	it('is removed even if the end of the fade is never announced', async () => {
		render(App);
		await settle();
		await vi.advanceTimersByTimeAsync(SHOWN_MS + 50 + FADE_LIMIT_MS);
		expect(boot()).toBeNull();
	});

	it('stays, with no shell behind it, until preferences resolve', async () => {
		let resolvePreferences: (value: ReturnType<typeof preferences>) => void = () => {};
		invoke.mockImplementation((command: string) => {
			if (command === 'load_preferences') {
				return new Promise((resolve) => {
					resolvePreferences = resolve;
				});
			}
			return Promise.resolve(null);
		});
		const { container } = render(App);
		await vi.advanceTimersByTimeAsync(SHOWN_MS + 2000);
		expect(container.querySelector('.app-shell')).toBeNull();
		expect(boot()).not.toHaveClass('boot-leaving');
		resolvePreferences(preferences());
	});
});

describe('a window that never gets an animation frame', () => {
	// Seen in CI: headless WebKitGTK under Xvfb never fired either frame, and the screen stayed
	// over the app swallowing every click. The timer takes the frames' place.
	it('leaves anyway, at the limit and not before', async () => {
		const frames = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
		render(App);
		await settle();
		await vi.advanceTimersByTimeAsync(SHOWN_MS + FRAMES_LIMIT_MS - 1);
		expect(boot()).not.toHaveClass('boot-leaving');
		await vi.advanceTimersByTimeAsync(1);
		expect(boot()).toHaveClass('boot-leaving');
		frames.mockRestore();
	});
});

describe('its stylesheet, in index.html', () => {
	const PAGE = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
	const rule = (selector: string) => PAGE.slice(PAGE.indexOf(`\t${selector} {`)).match(/\{([^}]*)\}/)?.[1] ?? '';

	it('covers the window, above everything else', () => {
		expect(rule('#boot-fallback')).toMatch(/position:\s*fixed/);
		expect(rule('#boot-fallback')).toMatch(/z-index:\s*99999/);
	});

	it('fades with a plain CSS transition', () => {
		expect(rule('#boot-fallback')).toMatch(/transition:\s*opacity/);
	});

	it('stops taking clicks the moment it starts to leave', () => {
		expect(rule('#boot-fallback.boot-leaving')).toMatch(/opacity:\s*0/);
		expect(rule('#boot-fallback.boot-leaving')).toMatch(/pointer-events:\s*none/);
	});

	it('keeps a transition of some length under reduced motion, so that its end is announced', () => {
		const reduced = PAGE.slice(PAGE.indexOf('@media (prefers-reduced-motion: reduce)'));
		expect(reduced).toMatch(/transition-duration:\s*1ms/);
	});
});
